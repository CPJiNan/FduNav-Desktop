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
import {createBusinessHandlers} from './business-handlers'
import {answerCli, cliEndpoint} from './cli-bridge'
import {DesktopCalendarWindow} from './desktop-calendar'

let database: AppDatabase | undefined
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let plugins: Awaited<ReturnType<typeof registerPluginHandlers>> | undefined
let desktopCalendar: DesktopCalendarWindow | undefined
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
    const calendar = desktopCalendar?.getSettings()
    target.setContextMenu(Menu.buildFromTemplate([
        {label: '打开 FduNav', click: showMainWindow},
        {
            label: '管理插件', click: () => {
                showMainWindow()
                plugins?.openManager(mainWindow)
            }
        },
        {type: 'separator'},
        {
            label: calendar?.visible ? '隐藏桌面日历' : '显示桌面日历', enabled: !!desktopCalendar,
            click: () => {
                if (!desktopCalendar) return
                if (desktopCalendar.getSettings().visible) desktopCalendar.hide()
                else void desktopCalendar.show().catch(error => dialog.showErrorBox('桌面日历', String(error)))
            }
        },
        {
            label: calendar?.locked ? '解锁桌面日历' : '锁定桌面日历', enabled: !!desktopCalendar && !!calendar?.visible,
            click: () => {
                if (desktopCalendar) desktopCalendar.setLocked(!desktopCalendar.getSettings().locked)
            }
        },
        {type: 'separator'},
        {label: '退出 FduNav', click: () => app.quit()},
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

app.on('before-quit', () => {
    quitting = true
    desktopCalendar?.dispose()
    closeAllTasks('应用退出')
})

function isAppUrl(value: string) {
    try {
        const url = new URL(value)
        return !app.isPackaged && process.env.ELECTRON_RENDERER_URL
            ? url.origin === new URL(process.env.ELECTRON_RENDERER_URL).origin
            : url.href.split('#')[0] === pathToFileURL(join(__dirname, '../renderer/index.html')).href
    } catch {
        return false
    }
}

function senderWindow(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null {
    if (event.senderFrame !== event.sender.mainFrame) return null
    return BrowserWindow.fromWebContents(event.sender)
}

ipcMain.on('window:minimize', event => senderWindow(event)?.minimize())
ipcMain.on('window:toggle-maximize', event => {
    const window = senderWindow(event)
    if (!window) return
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
})
ipcMain.on('window:close', event => senderWindow(event)?.close())
ipcMain.handle('window:is-maximized', event => senderWindow(event)?.isMaximized() ?? false)

function createWindow(): void {
    const window = new BrowserWindow({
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
            sandbox: true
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
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
    window.webContents.on('will-navigate', (event, url) => {
        if (!isAppUrl(url)) event.preventDefault()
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

const business = createBusinessHandlers(event => !!mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents &&
    !!senderWindow(event) && isAppUrl(event.senderFrame?.url ?? ''),
    () => mainWindow && !mainWindow.isDestroyed() ? mainWindow : null)
business.registerCli('app:quit', () => ({ok: true, data: null}))

const ready = app.whenReady().then(async () => {
    if (!primaryInstance) return false
    try {
        mkdirSync(app.getPath('userData'), {recursive: true})
        database = new AppDatabase(join(app.getPath('userData'), 'fdunav.sqlite'))
        const {register} = business
        registerAppInfoHandlers(register)
        registerGeneralSettingsHandlers(database, register)
        const accounts = await registerAccountHandlers(database, register)
        let agendaNotification: ReturnType<typeof setImmediate> | undefined
        database.onAgendaChanged = username => {
            if (agendaNotification || accounts.getState().username !== username) return
            agendaNotification = setImmediate(() => {
                agendaNotification = undefined
                if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('daily:changed')
                desktopCalendar?.publish()
            })
        }
        registerTimetableHandlers(database, accounts, register)
        registerCampusCardHandlers(accounts, register)
        registerLibraryHandlers(register)
        registerWeatherHandlers(register)
        const calendar = registerCalendarHandlers(database, accounts, register, showMainWindow)
        const todos = registerTodoHandlers(database, accounts, register, showMainWindow)
        const llm = registerLlmHandlers(database, register)
        desktopCalendar = new DesktopCalendarWindow(database, accounts, calendar, todos, llm,
            () => mainWindow, isAppUrl, ensureTray, () => updateTrayMenu())
        const research = registerResearchHandlers(database, accounts, register)
        plugins = await registerPluginHandlers(register, accounts, research.campus, () => {
            showMainWindow()
            return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
        })
        const notices = registerNoticeHandlers(database, accounts, llm, register, showMainWindow)
        const mail = registerMailHandlers(database, accounts, register)
        registerDailyReport(database, accounts, llm, mail, business.call, register, calendar.save, todos.save)
        registerChatHandlers(database, accounts, llm, notices, calendar, todos, mail, research, register)
        registerMessagePreferenceHandlers(database, register)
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
        if (desktopCalendar?.getSettings().visible) void desktopCalendar.show(false).catch(error =>
            console.error('无法恢复桌面日历', error))
    }
    app.on('activate', showMainWindow)
    return true
})

const executeCli = async (command: string, input: unknown) => await ready
    ? business.call(command, input) : {ok: false as const, error: 'FduNav 服务初始化失败。'}

const replyToCli = (endpoint: NonNullable<typeof cli>) => answerCli(endpoint, executeCli, command => {
    if (command === 'app:quit') app.quit()
})

app.on('second-instance', (_event, _args, _cwd, data) => {
    const endpoint = cliEndpoint((data as { cli?: unknown })?.cli)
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
