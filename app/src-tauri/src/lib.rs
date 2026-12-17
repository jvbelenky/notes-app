mod ocr;

use std::time::Duration;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_updater::UpdaterExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

const MAIN: &str = "main";
const HIDDEN: &str = "--hidden";
/// Added by an update Vivian asked for: the app comes back shown even if it started hidden.
const SHOW: &str = "--show";

/// Every window-state flag but `VISIBLE`: whether the window shows is decided here, not restored.
fn state_flags() -> StateFlags {
    StateFlags::all() & !StateFlags::VISIBLE
}

/// Whether this process should start hidden: the last of `--hidden` / `--show` wins. Updates
/// relaunch with this process's arguments plus their own, so the newest one is last.
/// `args_os`, so a non-UTF-8 argument can't panic.
fn launched_hidden() -> bool {
    hidden_by(std::env::args_os())
}

fn hidden_by<I: IntoIterator<Item = std::ffi::OsString>>(args: I) -> bool {
    args.into_iter().fold(false, |hidden, a| {
        if a == HIDDEN {
            true
        } else if a == SHOW {
            false
        } else {
            hidden
        }
    })
}

#[cfg(test)]
mod tests {
    use super::hidden_by;

    fn hidden(args: &[&str]) -> bool {
        hidden_by(args.iter().map(std::ffi::OsString::from))
    }

    #[test]
    fn last_flag_wins() {
        assert!(!hidden(&["notes.exe"]));
        assert!(hidden(&["notes.exe", "--hidden"]));
        assert!(!hidden(&["notes.exe", "--hidden", "--show"]));
        assert!(hidden(&["notes.exe", "--hidden", "--show", "--hidden"]));
        assert!(hidden(&["notes.exe", "--show", "--hidden"]));
    }
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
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

fn main_visible(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

/// One update round: check, download, wait for the window to be hidden, install.
/// `install` runs the NSIS installer and exits the process; the installer starts the app again.
async fn update_round(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let mut builder = app.updater_builder();
    // The updater relaunches the app with this process's arguments after `/ARGS`, and appends
    // `installer_args` after them, so this lands among the relaunch arguments: the app comes
    // back hidden. Not added twice when the app already runs with `--hidden`.
    if !launched_hidden() {
        builder = builder.installer_arg(HIDDEN);
    }
    let saver = app.clone();
    let updater = builder
        .on_before_exit(move || {
            let _ = saver.save_window_state(state_flags());
        })
        .build()?;

    log::info!("update: checking");
    let Some(update) = updater.check().await? else {
        log::info!("update: up to date");
        return Ok(());
    };
    log::info!("update: {} found, downloading", update.version);
    let bytes = update.download(|_, _| {}, || {}).await?;
    log::info!("update: downloaded, waiting for the window to be hidden");
    while main_visible(app) {
        tokio::time::sleep(Duration::from_secs(60)).await;
    }
    log::info!("update: installing");
    update.install(bytes)?;
    Ok(())
}

/// Settings' Update button: checks now. Up to date gives `false`. Otherwise it downloads, hides
/// the window (so the page saves pending typing), installs, and the app comes back shown.
#[tauri::command]
async fn update_now(app: AppHandle) -> Result<bool, String> {
    let saver = app.clone();
    let updater = app
        .updater_builder()
        .installer_arg(SHOW)
        .on_before_exit(move || {
            let _ = saver.save_window_state(state_flags());
        })
        .build()
        .map_err(|e| e.to_string())?;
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
        tokio::time::sleep(Duration::from_secs(6 * 60 * 60)).await;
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

            if !launched_hidden() {
                show_main(app.handle());
            }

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
