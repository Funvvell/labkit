use std::sync::{Arc, Mutex};

use crate::index::IndexManager;
use crate::native_preview::PreviewSession;
use crate::vault::VaultSession;

#[derive(Clone)]
pub struct AppState {
    pub(crate) vault: Arc<Mutex<Option<VaultSession>>>,
    pub index: IndexManager,
    pub native_preview: Arc<Mutex<Option<PreviewSession>>>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            vault: Arc::new(Mutex::new(None)),
            index: IndexManager::new(),
            native_preview: Arc::new(Mutex::new(None)),
        }
    }

    pub fn current_vault(&self) -> crate::error::Result<VaultSession> {
        let guard = self.vault.lock().unwrap_or_else(|error| error.into_inner());
        guard
            .clone()
            .ok_or_else(|| crate::error::AppError::not_found("no vault is open"))
    }

    pub fn set_vault(&self, session: VaultSession) {
        *self.vault.lock().unwrap_or_else(|error| error.into_inner()) = Some(session);
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
