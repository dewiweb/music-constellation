use tauri::Manager;
use std::process::Command;
use std::env;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_shell::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      
      // Find backend binary - try multiple locations
      let exe_dir = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()));
      
      // Possible paths for the backend binary
      let possible_paths: Vec<std::path::PathBuf> = vec![
        // AppImage: in usr/bin (Tauri strips the arch suffix)
        exe_dir.clone().map(|d| d.join("music-constellation-backend")).unwrap_or_default(),
        // Dev: in binaries folder with arch suffix
        exe_dir.clone().map(|d| d.join("../binaries/music-constellation-backend-x86_64-unknown-linux-gnu")).unwrap_or_default(),
        // Resource dir
        app.path().resource_dir().ok().map(|d| d.join("music-constellation-backend")).unwrap_or_default(),
      ];
      
      eprintln!("Looking for backend in:");
      for path in &possible_paths {
        eprintln!("  - {:?} (exists: {})", path, path.exists());
      }
      
      // Find first existing path
      if let Some(backend_path) = possible_paths.into_iter().find(|p| p.exists()) {
        eprintln!("Starting backend from: {:?}", backend_path);
        
        std::thread::spawn(move || {
          match Command::new(&backend_path).spawn() {
            Ok(child) => eprintln!("Backend started with PID: {:?}", child.id()),
            Err(e) => eprintln!("Failed to start backend: {}", e),
          }
        });
      } else {
        eprintln!("Backend binary not found!");
      }
      
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
