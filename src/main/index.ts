import {hostEvents} from './host-events'
import {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    type IpcMainEvent,
    type IpcMainInvokeEvent,
    Menu,
    nativeImage,
    Tray
} from 'electron'
import {isAbsolute, join} from 'node:path'
import {existsSync, mkdirSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {AppDatabase} from './database'
import {closeAllTasks} from './plugin-tasks'
import {registerAccountHandlers} from './accounts'
import {registerNoticeHandlers} from './notices'
import {registerMessagePreferenceHandlers} from './message-preferences'
import {registerDailyReport} from './daily-report'
import {registerLlmHandlers} from './llm'
import {registerTimetableHandlers} from './timetable'
import {registerCalendarHandlers} from './calendar'
import {registerChatHandlers} from './chat'
import {registerTodoHandlers} from './todos'
import {registerMailHandlers} from './mail'
import {registerCampusCardHandlers} from './campus-card'
import {registerLibraryHandlers} from './library'
import {registerWeatherHandlers} from './weather'
import {registerGeneralSettingsHandlers} from './general-settings'
import {registerAppInfoHandlers} from './app-info'
import {registerResearchHandlers} from './research'
import {registerPluginHandlers, registerPluginScheme} from './plugins'
import {builtinSettingLabels, isPluginSettingRoute} from '../shared/plugins'
import {createBusinessHandlers} from './business-handlers'
import {answerCli, cliEndpoint} from './cli-bridge'

let database: AppDatabase | undefined
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let plugins: Awaited<ReturnType<typeof registerPluginHandlers>> | undefined
registerPluginScheme()
const requestedProfile = process.env.FDUNAV_USER_DATA_DIR
const userDataPath = requestedProfile && isAbsolute(requestedProfile) ? requestedProfile : app.getPath('userData')
app.setName('FduNav')
app.setPath('userData', userDataPath)
app.setPath('sessionData', userDataPath)
app.setPath('cache', join(userDataPath, 'Cache'))
const cli = cliEndpoint({port: Number(process.env.FDUNAV_CLI_PORT), token: process.env.FDUNAV_CLI_TOKEN})
delete process.env.FDUNAV_CLI_PORT
delete process.env.FDUNAV_CLI_TOKEN
const primaryInstance = app.requestSingleInstanceLock(cli ? {cli} : undefined)
if (!primaryInstance) app.quit()
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId('top.cpjinan.fdunav')

function showMainWindow() {
    if (quitting) return
    if (!mainWindow || mainWindow.isDestroyed()) {
        if (database) createWindow()
        return
    }
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
}

function appIconPath() {
    return [join(app.getAppPath(), 'resources/icon.png'), join(__dirname, '../../resources/icon.png')].find(existsSync)
}

function updateTrayMenu(target = tray) {
    if (!target || target.isDestroyed()) return
    target.setContextMenu(Menu.buildFromTemplate([
        {label: '打开 FduNav', click: showMainWindow},
        {
            label: '原生设置',
            submenu: Object.entries(builtinSettingLabels).flatMap(([id, label]) => {
                const route = `settings.${id}`
                if (!isPluginSettingRoute(route)) return []
                return [{label, click: () => plugins?.navigateMain(route, '')}]
            })
        },
        {
            label: '管理插件', click: () => {
                showMainWindow()
                plugins?.openManager(mainWindow)
            }
        },
        {type: 'separator'},
        ...plugins?.widgets.trayItems() ?? [],
        {type: 'separator'},
        {
            label: '退出 FduNav', click: () => {
                app.quit()
            }
        },
    ]))
}

function ensureTray() {
    if (tray && !tray.isDestroyed()) return
    const path = appIconPath()
    if (!path) throw new Error('未找到托盘图标。')
    const icon = nativeImage.createFromPath(path).resize({width: 32, height: 32})
    if (icon.isEmpty()) throw new Error('无法读取托盘图标。')
    const next = new Tray(icon)
    try {
        next.setToolTip('FduNav')
        updateTrayMenu(next)
        next.on('click', showMainWindow)
        next.on('double-click', showMainWindow)
        tray = next
    } catch (error) {
        next.destroy()
        throw error
    }
}

let disposing = false
app.on('before-quit', event => {
    quitting = true
    if (plugins && !disposing) {
        event.preventDefault()
        disposing = true
        void plugins.dispose().finally(() => app.quit())
    }
    closeAllTasks('应用退出')
})

function isAppUrl(value: string) {
    try {
        const url = new URL(value)
        const renderer = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
        const expected = renderer ? new URL(renderer) : pathToFileURL(join(__dirname, '../renderer/index.html'))
        url.hash = ''
        expected.hash = ''
        if (url.username || url.password) return false
        if (url.href === expected.href) return true
        return !!renderer && expected.pathname === '/' && url.origin === expected.origin &&
            url.pathname === '/index.html' && url.search === expected.search
    } catch {
        return false
    }
}

function senderWindow(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isAppUrl(event.senderFrame.url)) return null
    const window = BrowserWindow.fromWebContents(event.sender)
    return window && !window.isDestroyed() ? window : null
}

function mainSender(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null {
    const window = senderWindow(event)
    return window && window === mainWindow ? window : null
}

ipcMain.on('window:minimize', event => {
    mainSender(event)?.minimize()
})
ipcMain.on('window:toggle-maximize', event => {
    const window = mainSender(event)
    if (!window) return
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
})
ipcMain.on('window:close', event => {
    mainSender(event)?.close()
})
ipcMain.handle('window:is-maximized', event => mainSender(event)?.isMaximized() ?? false)

function createWindow(show = true): void {
    const window = new BrowserWindow({
        show,
        width: 1000,
        height: 700,
        minWidth: 360,
        minHeight: 420,
        frame: false,
        title: 'FduNav',
        icon: appIconPath(),
        webPreferences: {
            preload: join(__dirname, '../preload/index.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webviewTag: false,
            navigateOnDragDrop: false
        }
    })
    mainWindow = window
    window.on('closed', () => {
        mainWindow = null
    })
    window.on('query-session-end', () => {
        quitting = true
    })
    window.on('close', event => {
        if (quitting) return
        event.preventDefault()
        if (database?.getCloseAction() === 'tray') {
            try {
                ensureTray()
                window.hide()
            } catch {
                dialog.showErrorBox('无法最小化至托盘', '托盘初始化失败，窗口已保留。请重试或在通用设置中选择“退出 FduNav”。')
            }
        } else app.quit()
    })

    window.setMenu(null)
    plugins?.attach(window)
    window.webContents.on('before-input-event', (event, input) => {
        const shortcut = process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta
        if (input.type !== 'keyDown' || input.isAutoRepeat || input.isComposing || !shortcut ||
            input.alt || input.shift || input.code !== 'Comma') return
        event.preventDefault()
        plugins?.navigateMain('settings.general', '')
    })
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
    window.webContents.on('will-navigate', (event, url) => {
        if (!isAppUrl(url)) event.preventDefault()
    })
    window.webContents.on('will-redirect', event => {
        if (event.isMainFrame && !isAppUrl(event.url)) event.preventDefault()
    })
    const publishMaximized = () => {
        window.webContents.send('window:maximized-changed', window.isMaximized())
    }
    window.on('maximize', publishMaximized)
    window.on('unmaximize', publishMaximized)

    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
        void window.loadURL(process.env.ELECTRON_RENDERER_URL)
    } else {
        void window.loadFile(join(__dirname, '../renderer/index.html'))
    }
}

const business = createBusinessHandlers((event, channel, input) => {
        const window = senderWindow(event)
        return window !== null && (window === mainWindow || plugins?.widgets.authorize(event, channel, input) === true)
    },
    () => mainWindow && !mainWindow.isDestroyed() ? mainWindow : null)
business.registerCli('app:quit', () => ({ok: true, data: null}))

const ready = app.whenReady().then(async () => {
    if (!primaryInstance) return false
    try {
        mkdirSync(app.getPath('userData'), {recursive: true})
        database = new AppDatabase(join(app.getPath('userData'), 'fdunav.sqlite'))
        const {register} = business
        registerAppInfoHandlers(register)
        registerGeneralSettingsHandlers(database, register, () => plugins?.pageIds() ?? [])
        const accounts = await registerAccountHandlers(database, register)
        let agendaNotification: ReturnType<typeof setImmediate> | undefined
        database.onAgendaChanged = username => {
            if (agendaNotification || accounts.getState().username !== username) return
            agendaNotification = setImmediate(() => {
                agendaNotification = undefined
                hostEvents.emit('change', 'agenda:changed')
                hostEvents.emit('change', 'daily:changed')
            })
        }
        const timetable = registerTimetableHandlers(database, accounts, register)
        const card = registerCampusCardHandlers(accounts, register)
        const library = registerLibraryHandlers(register)
        const weather = registerWeatherHandlers(register)
        const calendar = registerCalendarHandlers(database, accounts, register, showMainWindow)
        const todos = registerTodoHandlers(database, accounts, register, showMainWindow)
        const llm = registerLlmHandlers(database, register)
        const research = registerResearchHandlers(database, accounts, register)
        plugins = await registerPluginHandlers(register, accounts, research.campus, () => {
            showMainWindow()
            return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
        }, {
            db: database,
            llm,
            dispatch: business.dispatch,
            mainWindow: () => mainWindow,
            prepareTray: ensureTray,
            changed: updateTrayMenu
        })
        const notices = registerNoticeHandlers(database, accounts, llm, register, showMainWindow)
        const mail = registerMailHandlers(database, accounts, register)
        registerDailyReport(database, accounts, llm, register, {
            timetable, calendar, todos, notices, mail, weather, card, library, plugins
        })
        registerChatHandlers(database, accounts, llm, notices, calendar, todos, mail, research, register)
        registerMessagePreferenceHandlers(database, register)
        business.setRuntime(plugins.runtime)
        await plugins.runtime.sync()
    } catch (error) {
        console.error('FduNav 启动失败', error)
        if (!cli) {
            dialog.showErrorBox('FduNav 启动失败', error instanceof Error ? error.message : '初始化失败，请查看终端输出。')
            app.quit()
        }
        return false
    }
    if (!cli) {
        createWindow()
        void plugins.widgets.restore().then(() => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.moveTop()
        }).catch((error: unknown) => {
            console.error('无法恢复桌面组件', error)
        })
    }
    app.on('activate', showMainWindow)
    return true
})

const executeCli = async (command: string, input: unknown) => {
    if (!await ready) return {ok: false as const, error: 'FduNav 服务初始化失败。'}
    if (!mainWindow && plugins?.runtime.needsRenderer) createWindow(false)
    return business.call(command, input)
}

const replyToCli = (endpoint: NonNullable<typeof cli>) => answerCli(endpoint, executeCli, command => {
    if (command === 'app:quit') app.quit()
})

app.on('second-instance', (_event, _args, _cwd, data) => {
    const endpoint = cliEndpoint((data as { cli?: unknown } | null)?.cli)
    if (endpoint) void replyToCli(endpoint)
    else void ready.then(initialized => {
        if (initialized) showMainWindow()
    })
})

if (primaryInstance && cli) void replyToCli(cli).then(async () => {
    if (!await ready) app.quit()
})

app.on('will-quit', () => {
    tray?.destroy()
    database?.close()
})

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !cli) app.quit()
})
