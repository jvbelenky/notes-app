mod ocr;

use std::time::Duration;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_updater::{Updater, UpdaterExt};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

const MAIN: &str = "main";
const HIDDEN: &str = "--hidden";
/// Added by an update Vivian asked for: the app comes back shown even if it started hidden.
const SHOW: &str = "--show";
/// Added by an update installed while the window was minimized: the app comes back minimized.
const MINIMIZED: &str = "--minimized";
/// How long the computer sits untouched before an update installs over a window left open.
const IDLE_BEFORE_INSTALL: Duration = Duration::from_secs(10 * 60);

/// How the window starts: at login and after an update installed while hidden it stays in the tray.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Start {
    Shown,
    Hidden,
    Minimized,
}

impl Start {
    fn flag(self) -> &'static str {
        match self {
            Start::Shown => SHOW,
            Start::Hidden => HIDDEN,
            Start::Minimized => MINIMIZED,
        }
    }
}

/// Every window-state flag but `VISIBLE`: whether the window shows is decided here, not restored.
fn state_flags() -> StateFlags {
    StateFlags::all() & !StateFlags::VISIBLE
}

/// How this process should start: the last of `--hidden` / `--show` / `--minimized` wins.
/// Updates relaunch with this process's arguments plus their own, so the newest one is last.
/// `args_os`, so a non-UTF-8 argument can't panic.
fn launched() -> Start {
    start_by(std::env::args_os())
}

fn start_by<I: IntoIterator<Item = std::ffi::OsString>>(args: I) -> Start {
    args.into_iter().fold(Start::Shown, |start, a| {
        if a == HIDDEN {
            Start::Hidden
        } else if a == SHOW {
            Start::Shown
        } else if a == MINIMIZED {
            Start::Minimized
        } else {
            start
        }
    })
}

/// When a downloaded update may install, and how the app then comes back. Never while someone
/// may be typing: the window is in the tray, minimized, or the computer has been left alone.
fn install_as(visible: bool, minimized: bool, idle: Duration) -> Option<Start> {
    if !visible {
        Some(Start::Hidden)
    } else if minimized {
        Some(Start::Minimized)
    } else if idle >= IDLE_BEFORE_INSTALL {
        Some(Start::Shown)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::{install_as, start_by, Start, IDLE_BEFORE_INSTALL};
    use std::time::Duration;

    fn start(args: &[&str]) -> Start {
        start_by(args.iter().map(std::ffi::OsString::from))
    }

    #[test]
    fn last_flag_wins() {
        assert_eq!(start(&["notes.exe"]), Start::Shown);
        assert_eq!(start(&["notes.exe", "--hidden"]), Start::Hidden);
        assert_eq!(start(&["notes.exe", "--hidden", "--show"]), Start::Shown);
        assert_eq!(start(&["notes.exe", "--hidden", "--show", "--hidden"]), Start::Hidden);
        assert_eq!(start(&["notes.exe", "--hidden", "--minimized"]), Start::Minimized);
        assert_eq!(start(&["notes.exe", "--minimized", "--show"]), Start::Shown);
    }

    #[test]
    fn installs_only_when_nobody_is_typing() {
        let busy = Duration::from_secs(5);
        assert_eq!(install_as(false, false, busy), Some(Start::Hidden));
        assert_eq!(install_as(true, true, busy), Some(Start::Minimized));
        assert_eq!(install_as(true, false, busy), None);
        assert_eq!(install_as(true, false, IDLE_BEFORE_INSTALL), Some(Start::Shown));
    }
}

/// How long since the last key press or mouse move anywhere on the computer.
#[cfg(windows)]
fn idle() -> Duration {
    use windows::Win32::{
        System::SystemInformation::GetTickCount,
        UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
    };
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    if !unsafe { GetLastInputInfo(&mut info) }.as_bool() {
        return Duration::ZERO;
    }
    Duration::from_millis(u64::from(unsafe { GetTickCount() }.wrapping_sub(info.dwTime)))
}

#[cfg(not(windows))]
fn idle() -> Duration {
    Duration::ZERO
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Puts the window the way `start` says. Hidden leaves it in the tray.
fn come_back(app: &AppHandle, start: Start) {
    match start {
        Start::Shown => show_main(app),
        Start::Minimized => {
            if let Some(window) = app.get_webview_window(MAIN) {
                let _ = window.show();
                let _ = window.minimize();
            }
        }
        Start::Hidden => {}
    }
}

/// Hides the window first so the page saves pending typing on `visibilitychange`, then exits.
fn quit(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.hide();
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(1)).await;
        app.exit(0);
    });
}

fn install_state(app: &AppHandle) -> Option<Start> {
    let Some(window) = app.get_webview_window(MAIN) else {
        return Some(Start::Hidden);
    };
    install_as(
        window.is_visible().unwrap_or(false),
        window.is_minimized().unwrap_or(false),
        idle(),
    )
}

/// An updater whose install relaunches the app as `back`. The relaunch gets this process's
/// arguments, then these, and the last flag wins; one is added only when it changes something,
/// so arguments don't pile up over many updates.
fn updater_for(app: &AppHandle, back: Start) -> tauri_plugin_updater::Result<Updater> {
    let mut builder = app.updater_builder();
    if launched() != back {
        builder = builder.installer_arg(back.flag());
    }
    let saver = app.clone();
    builder
        .on_before_exit(move || {
            let _ = saver.save_window_state(state_flags());
        })
        .build()
}

/// One update round: check, download, wait until nobody is typing, install. `install` runs the
/// NSIS installer and exits the process; the installer starts the app again, as it was.
async fn update_round(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    log::info!("update: checking");
    let Some(found) = updater_for(app, Start::Hidden)?.check().await? else {
        log::info!("update: up to date");
        return Ok(());
    };
    log::info!("update: {} found, downloading", found.version);
    let bytes = found.download(|_, _| {}, || {}).await?;
    log::info!("update: downloaded, waiting for the window to be hidden or minimized, or the computer idle");
    let back = loop {
        if let Some(back) = install_state(app) {
            break back;
        }
        tokio::time::sleep(Duration::from_secs(60)).await;
    };
    // An update's relaunch arguments are fixed when it's found, so it's found again with the
    // ones for how the window is now. A newer release since is downloaded instead.
    let Some(update) = updater_for(app, back)?.check().await? else {
        return Ok(());
    };
    let bytes = if update.version == found.version {
        bytes
    } else {
        log::info!("update: {} found instead, downloading", update.version);
        update.download(|_, _| {}, || {}).await?
    };
    if back != Start::Hidden {
        if let Some(window) = app.get_webview_window(MAIN) {
            let _ = window.hide();
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    log::info!("update: installing, coming back {back:?}");
    if let Err(e) = update.install(bytes) {
        come_back(app, back);
        return Err(e.into());
    }
    Ok(())
}

/// Settings' Update button: checks now. Up to date gives `false`. Otherwise it downloads, hides
/// the window (so the page saves pending typing), installs, and the app comes back shown.
#[tauri::command]
async fn update_now(app: AppHandle) -> Result<bool, String> {
    let updater = updater_for(&app, Start::Shown).map_err(|e| e.to_string())?;
    log::info!("update now: checking");
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        log::info!("update now: up to date");
        return Ok(false);
    };
    log::info!("update now: {} found, downloading", update.version);
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.hide();
    }
    tokio::time::sleep(Duration::from_secs(1)).await;
    log::info!("update now: installing");
    if let Err(e) = update.install(bytes) {
        show_main(&app);
        log::warn!("update failed: {e}");
        return Err(e.to_string());
    }
    Ok(true)
}

async fn update_loop(app: AppHandle) {
    tokio::time::sleep(Duration::from_secs(60)).await;
    loop {
        if let Err(e) = update_round(&app).await {
            log::warn!("update failed: {e}");
        }
        tokio::time::sleep(Duration::from_secs(60 * 60)).await;
    }
}

pub fn run() {
    tauri::Builder::default()
        // A second launch shows the running window, unless it is itself a hidden start.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !args.iter().any(|a| a == HIDDEN) {
                show_main(app);
            }
        }))
        // The page opens links itself (Ctrl+click): the plugin's own click handler would also
        // open a link on any click, since the editor's links carry target=_blank.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        // Each updater step (`log::info!`) and failure (`log::warn!`) lands in a file in the app's log directory.
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .clear_targets()
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir { file_name: None },
                ))
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![HIDDEN]),
        ))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(state_flags())
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![update_now, ocr::ocr])
        .setup(|app| {
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quit_item])?;
            let mut tray = TrayIconBuilder::with_id("main")
                .tooltip("Notes")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    if event.id().as_ref() == "quit" {
                        quit(app);
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            come_back(app.handle(), launched());

            tauri::async_runtime::spawn(update_loop(app.handle().clone()));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
