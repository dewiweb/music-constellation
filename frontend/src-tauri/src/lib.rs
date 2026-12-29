use std::net::TcpListener;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{Manager, RunEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

type SharedBackendChild = Arc<Mutex<Option<CommandChild>>>;

struct BackendSession {
    port: AtomicU16,
    token: String,
}

#[derive(serde::Serialize)]
struct BackendConfigResponse {
    port: u16,
    token: String,
}

#[tauri::command]
fn get_backend_config(state: tauri::State<'_, BackendSession>) -> Option<BackendConfigResponse> {
    match state.inner().port.load(Ordering::Relaxed) {
        0 => None,
        port => Some(BackendConfigResponse {
            port,
            token: state.inner().token.clone(),
        }),
    }
}

#[tauri::command]
fn get_backend_port(state: tauri::State<'_, BackendSession>) -> Option<u16> {
    match state.inner().port.load(Ordering::Relaxed) {
        0 => None,
        port => Some(port),
    }
}

fn find_available_port() -> Option<u16> {
    for port in 8001..=8099 {
        if TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Some(port);
        }
    }

    TcpListener::bind(("127.0.0.1", 0))
        .ok()?
        .local_addr()
        .ok()
        .map(|address| address.port())
}

fn kill_backend(backend_child: &SharedBackendChild) {
    let child = backend_child.lock().ok().and_then(|mut slot| slot.take());

    if let Some(child) = child {
        let pid = child.pid();
        match child.kill() {
            Ok(()) => eprintln!("Backend process {pid} stopped"),
            Err(error) => eprintln!("Failed to stop backend process {pid}: {error}"),
        }
    }
}

fn spawn_backend(
    app: &tauri::App,
    backend_child: SharedBackendChild,
    port: u16,
    token: &str,
) -> bool {
    eprintln!("Starting backend on port {port}");

    let command = match app.shell().sidecar("music-constellation-backend") {
        Ok(command) => command,
        Err(error) => {
            eprintln!("Backend binary not found: {error}");
            return false;
        }
    };

    let command = command
        .env("MUSIC_CONSTELLATION_PORT", port.to_string())
        .env("MUSIC_CONSTELLATION_AUTH_TOKEN", token)
        .set_process_group(true)
        .kill_on_drop(true);

    match command.spawn() {
        Ok((mut rx, child)) => {
            eprintln!("Backend started with PID: {}", child.pid());
            if let Ok(mut slot) = backend_child.lock() {
                *slot = Some(child);
            }

            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) => {
                            println!("backend: {}", String::from_utf8_lossy(&line).trim_end());
                        }
                        CommandEvent::Stderr(line) => {
                            eprintln!("backend: {}", String::from_utf8_lossy(&line).trim_end());
                        }
                        CommandEvent::Error(error) => {
                            eprintln!("backend output error: {error}");
                        }
                        CommandEvent::Terminated(status) => {
                            eprintln!(
                                "Backend exited (code: {:?}, signal: {:?})",
                                status.code, status.signal
                            );
                        }
                        _ => {}
                    }
                }
            });
            true
        }
        Err(error) => {
            eprintln!("Failed to start backend: {error}");
            false
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let backend_child: SharedBackendChild = Arc::new(Mutex::new(None));
    let backend_child_for_setup = Arc::clone(&backend_child);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(BackendSession {
            port: AtomicU16::new(0),
            token: uuid::Uuid::new_v4().simple().to_string(),
        })
        .invoke_handler(tauri::generate_handler![
            get_backend_config,
            get_backend_port
        ])
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            if let Some(port) = find_available_port() {
                app.state::<BackendSession>()
                    .inner()
                    .port
                    .store(port, Ordering::Relaxed);
                let token = app.state::<BackendSession>().inner().token.clone();
                if !spawn_backend(app, Arc::clone(&backend_child_for_setup), port, &token) {
                    app.state::<BackendSession>()
                        .inner()
                        .port
                        .store(0, Ordering::Relaxed);
                }
            } else {
                eprintln!("No available port found for backend");
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(move |_app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            kill_backend(&backend_child);
        }
    });
}
