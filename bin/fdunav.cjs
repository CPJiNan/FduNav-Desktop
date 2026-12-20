const {spawn} = require('node:child_process')
const {randomBytes} = require('node:crypto')
const {createReadStream, readFileSync} = require('node:fs')
const {createServer} = require('node:http')
const {join} = require('node:path')
const {version} = require('../package.json')

const maxInputBytes = 64 * 1024 * 1024
const maxResultBytes = 128 * 1024 * 1024
const help = `用法：fdunav <模块> <操作> [--json <JSON> | --file <路径> | --stdin]
      fdunav help <模块> <操作>
      fdunav commands
      fdunav --version

业务命令在 stdout 输出一行 JSON。失败时退出码为 1，命令格式有误时为 2。
使用 commands 查看当前应用支持的所有业务命令。`

const helpFlags = ['--help', '-h']
const versionFlags = ['--version', '-v']

function formatHelp(name, summary, syntax, notes, aliases = []) {
    const sections = [
        ['名称', [`fdunav ${name}`]],
        ['摘要', [summary]],
        ['语法', syntax],
        ...(aliases.length ? [['别名', aliases]] : []),
        ['备注', notes]
    ]
    return sections.map(([title, lines]) => title + '\n    ' + lines.join('\n    ')).join('\n\n')
}

function tableCells(line) {
    return line.split('|').slice(1, -1).map(cell => cell.trim().replaceAll('`', ''))
}

function inputFields(sections, input) {
    const fields = []
    for (const section of sections) {
        const [type, ...lines] = section.split(/\r?\n/)
        if (!input.includes(type) && !fields.some(field => field.includes(type))) continue
        const rows = lines.filter(line => line.startsWith('| `')).map(tableCells)
        if (type === '提醒时间') {
            fields.push(`提醒时间以分钟为单位，可用值为 ${rows.map(([value]) => value).join('、')}（-1 不提醒，0 准时）。`)
            continue
        }
        fields.push(`${type} 字段`)
        for (const [field, value, required, description] of rows) {
            fields.push(`    ${field}  ${value}（${required === '是' ? '必填' : '可选'}）  ${description}`)
        }
    }
    return fields
}

function commandHelp(args) {
    if (!args.length) return help
    const name = args.join(' ')
    if (name === 'help' || helpFlags.includes(name)) {
        return formatHelp('help', '显示用法或指定命令的帮助。', [
            'fdunav help [<模块> <操作>]',
            'fdunav <模块> <操作> --help',
            'fdunav --help <模块> <操作>'
        ], ['查看帮助不会执行目标命令。'], helpFlags)
    }
    if (versionFlags.includes(name)) {
        return formatHelp('--version', '显示 FduNav 的版本号。', ['fdunav --version'],
            ['版本号以纯文本输出。'], ['-v'])
    }
    if (name !== 'commands' && args.length !== 2) throw new Error('请使用 fdunav help <模块> <操作> 查看命令帮助。')

    const [manual, ...types] = readFileSync(join(__dirname, '../docs/cli.md'), 'utf8').split(/^### /m)
    const row = manual.split(/\r?\n/).filter(line => line.startsWith('| `')).map(tableCells)
        .find(cells => cells.length === 4 && cells[0] === name)
    if (!row) throw new Error('没有找到该命令的帮助。请运行 fdunav commands 查看可用命令。')
    const [, summary, input, output] = row
    const syntax = []
    const notes = []
    if (input === '—' || input.includes('可选')) syntax.push(`fdunav ${name}`)
    if (input !== '—') {
        for (const option of ['--json <JSON>', '--file <路径>', '--stdin']) syntax.push(`fdunav ${name} ${option}`)
        notes.push(`输入 JSON 为 ${input}。`, ...inputFields(types, input))
    }
    notes.push(`成功时返回的 data 为 ${output}。`)
    return formatHelp(name, summary, syntax, notes)
}

async function readText(stream, maxBytes) {
    const chunks = []
    let bytes = 0
    for await (const chunk of stream) {
        bytes += chunk.length
        if (bytes > maxBytes) throw new Error('JSON 数据超出大小上限。')
        chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
}

async function parseArgs([domain, action, ...args]) {
    if (domain === 'commands' && action === undefined) return {command: domain}
    const word = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
    if (!word.test(domain) || !action || !action.split('.').every(part => word.test(part))) throw new Error('请提供有效的领域和操作。')
    const command = `${domain}:${action}`
    if (!args.length) return {command}

    const [option, value] = args
    let json
    if (option === '--stdin' && args.length === 1) json = await readText(process.stdin, maxInputBytes)
    else if (option === '--file' && args.length === 2) json = await readText(createReadStream(value), maxInputBytes)
    else if (option === '--json' && args.length === 2) json = value
    else throw new Error('请使用 --json、--file 或 --stdin 提供一个 JSON 参数。')
    if (Buffer.byteLength(json) > maxInputBytes) throw new Error('JSON 数据超出大小上限。')
    let input
    try {
        input = JSON.parse(json.replace(/^\uFEFF/, ''))
    } catch {
        throw new Error('输入不是有效的 JSON。')
    }
    if (Buffer.byteLength(JSON.stringify(input)) > maxInputBytes) throw new Error('JSON 数据超出大小上限。')
    return {command, input}
}

function launchApp(port, token) {
    const env = {...process.env, FDUNAV_CLI_PORT: String(port), FDUNAV_CLI_TOKEN: token}
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(process.execPath, [], {
        detached: true, stdio: 'ignore', windowsHide: true, env
    })
    child.unref()
    return child
}

async function requestApp(request) {
    const token = randomBytes(32).toString('hex')
    const authorization = `Bearer ${token}`
    let accepted = false
    let timer
    const server = createServer()
    try {
        return await new Promise((resolve, reject) => {
            server.on('error', reject)
            server.on('request', async (incoming, response) => {
                if (incoming.method !== 'POST' || incoming.headers.authorization !== authorization) {
                    response.writeHead(404).end()
                    return
                }
                if (incoming.url === '/request' && !accepted) {
                    accepted = true
                    clearTimeout(timer)
                    timer = setTimeout(() => reject(new Error('等待 FduNav 业务结果超时。')), 10 * 60_000)
                    response.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(request))
                } else if (incoming.url === '/result' && accepted) {
                    try {
                        const result = JSON.parse(await readText(incoming, maxResultBytes))
                        response.writeHead(204).end(() => resolve(result))
                    } catch (error) {
                        response.writeHead(400).end()
                        reject(error)
                    }
                } else response.writeHead(404).end()
            })
            server.listen(0, '127.0.0.1', () => {
                timer = setTimeout(() => reject(new Error('未连接到 FduNav。请确认当前安装的 FduNav 运行正常。')), 30_000)
                try {
                    launchApp(server.address().port, token).on('error', reject)
                } catch (error) {
                    reject(error)
                }
            })
        })
    } finally {
        clearTimeout(timer)
        server.close()
        server.closeAllConnections()
    }
}

function print(result, exitCode) {
    console.log(JSON.stringify(result))
    process.exitCode = exitCode
}

async function cli(args) {
    if (!process.versions.electron) throw new Error('请通过 FduNav 安装包提供的 fdunav 命令运行。')
    if (!args.length) return console.log(help)
    if (args.length === 1 && versionFlags.includes(args[0])) return console.log(version)

    let request
    try {
        if (args[0] === 'help' || helpFlags.includes(args[0])) return console.log(commandHelp(args.slice(1)))
        if (args.length <= 3 && helpFlags.includes(args.at(-1))) return console.log(commandHelp(args.slice(0, -1)))
        request = await parseArgs(args)
    } catch (error) {
        return print({ok: false, error: error.message}, 2)
    }
    const result = await requestApp(request)
    print(result, result.ok ? 0 : 1)
}

cli(process.argv.slice(2)).catch(error => print({ok: false, error: error.message}, 1))
