use std::path::PathBuf;

pub struct RenameBranchCommand {
    /// Bóveda activa (o subrepositorio).
    pub vault_path: PathBuf,
    pub old_name: String,
    pub new_name: String,
}
