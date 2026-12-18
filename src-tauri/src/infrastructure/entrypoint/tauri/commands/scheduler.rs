//! El reloj de las tareas periódicas. Cada pocos segundos mira cuáles tocan y avisa al frontend con
//! `scheduler://run`; el frontend las ejecuta y devuelve el resultado con `scheduler_report`.
//! Cada cambio sale entero en `scheduler://changed` para el indicador de la barra de estado.

use crate::domain::scheduler::{Job, JobSpec, Scheduler};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

const TICK: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct SchedulerState(pub Mutex<Scheduler>);

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn snapshot(state: &SchedulerState) -> Vec<Job> {
    state.0.lock().map(|s| s.jobs().to_vec()).unwrap_or_default()
}

fn changed(app: &AppHandle, state: &SchedulerState) {
    let _ = app.emit("scheduler://changed", snapshot(state));
}

fn launch(app: &AppHandle, state: &SchedulerState, force: Option<&str>) {
    let due = match state.0.lock() {
        Ok(mut s) => {
            let mut expired = s.expire(now());
            let due = s.take_due(now(), force);
            expired |= !due.is_empty();
            if !expired {
                return;
            }
            due
        }
        Err(_) => return,
    };
    for job in &due {
        let _ = app.emit("scheduler://run", job);
    }
    changed(app, state);
}

/// Arranca el reloj; se llama una vez desde `setup`.
pub fn start(app: &AppHandle) {
    app.manage(SchedulerState::default());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(TICK);
        loop {
            tick.tick().await;
            launch(&app, &app.state::<SchedulerState>(), None);
        }
    });
}

#[tauri::command]
pub fn scheduler_list(state: State<'_, SchedulerState>) -> Vec<Job> {
    snapshot(&state)
}

#[tauri::command]
pub fn scheduler_register(app: AppHandle, state: State<'_, SchedulerState>, spec: JobSpec) {
    if let Ok(mut s) = state.0.lock() {
        s.register(spec, now());
    }
    changed(&app, &state);
}

#[tauri::command]
pub fn scheduler_unregister(app: AppHandle, state: State<'_, SchedulerState>, id: String) {
    let removed = state.0.lock().map(|mut s| s.unregister(&id)).unwrap_or(false);
    if removed {
        changed(&app, &state);
    }
}

#[tauri::command]
pub fn scheduler_set_paused(app: AppHandle, state: State<'_, SchedulerState>, id: String, paused: bool) {
    if let Ok(mut s) = state.0.lock() {
        s.set_paused(&id, paused, now());
    }
    changed(&app, &state);
}

#[tauri::command]
pub fn scheduler_run_now(app: AppHandle, state: State<'_, SchedulerState>, id: String) {
    launch(&app, &state, Some(&id));
}

#[tauri::command]
pub fn scheduler_report(
    app: AppHandle,
    state: State<'_, SchedulerState>,
    id: String,
    ok: bool,
    summary: String,
) {
    if let Ok(mut s) = state.0.lock() {
        s.finish(&id, if ok { Ok(summary) } else { Err(summary) }, now());
    }
    changed(&app, &state);
}
