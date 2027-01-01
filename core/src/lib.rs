//! Cœur partagé de KI-MOBILE.
//!
//! Définit le protocole d'échange entre le PC (Electron) et le téléphone (Android)
//! ainsi que la logique d'appairage. Le transport (WebSocket / WebRTC) reste
//! géré par chaque plateforme ; ce crate ne traite que les messages.

pub mod pairing;

use serde::{Deserialize, Serialize};

/// Version du protocole. Incrémenter en cas de changement incompatible.
pub const PROTOCOL_VERSION: u32 = 1;

/// Taille maximale d'un fichier transféré (25 Mio).
pub const MAX_FILE_SIZE: u64 = 25 * 1024 * 1024;
/// Taille utile d'un bloc en octets (encodé en base64 dans le JSON).
pub const FILE_CHUNK_SIZE: usize = 32 * 1024;
/// Longueur maximale du nom de fichier après assainissement.
pub const MAX_FILE_NAME: usize = 120;

/// Commandes PC autorisées (liste blanche). Toute autre valeur est refusée.
pub const ALLOWED_PC_COMMANDS: &[&str] = &[
    "lock",
    "volume_up",
    "volume_down",
    "mute",
    "media_play_pause",
    "media_next",
    "media_prev",
];

pub fn is_allowed_pc_command(command: &str) -> bool {
    ALLOWED_PC_COMMANDS.contains(&command)
}

/// Commandes téléphone autorisées (préparation : verrouillage/localisation/sonnerie).
pub const ALLOWED_PHONE_COMMANDS: &[&str] = &[
    "ring",
    "stop_ring",
    "lock",
    "unlock",
];

pub fn is_allowed_phone_command(command: &str) -> bool {
    ALLOWED_PHONE_COMMANDS.contains(&command)
}

/// Messages échangés entre le PC et le téléphone (JSON, étiquetés par `type`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Message {
    /// Première poignée de main : chaque appareil annonce son nom et sa version.
    Hello { device_name: String, protocol_version: u32 },
    /// Envoi du code d'appairage (affiché en QR code côté PC).
    Pair { code: String },
    /// Réponse à un appairage : `true` si le code est accepté.
    /// En cas d'acceptation, le PC renvoie un jeton d'appareil pour les reconnexions.
    PairResult {
        accepted: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        token: Option<String>,
    },
    /// Reconnexion d'un appareil déjà appairé, avec le jeton reçu à l'appairage.
    Resume { token: String },
    /// Réponse à une reconnexion : `false` si le jeton n'est plus reconnu.
    ResumeResult { accepted: bool },
    /// Mesure de latence et de vivacité de la connexion.
    Ping { id: u64 },
    Pong { id: u64 },
    /// État du téléphone affiché dans le tableau de bord.
    Status(DeviceStatus),
    /// Notification du téléphone transférée au PC (seulement si son application est autorisée).
    Notification(NotificationInfo),
    /// Application émettant des notifications : métadonnées seules, sans contenu.
    AppSource { package: String, app: String },
    /// Liste des applications dont les notifications peuvent être transférées (envoyée par le PC).
    NotificationFilter { allowed_packages: Vec<String> },
    /// Active ou désactive l'accès aux SMS (envoyé par le PC ; désactivé par défaut).
    SmsSync { enabled: bool },
    /// Historique récent des SMS, transféré après activation côté PC.
    SmsHistory { messages: Vec<SmsInfo> },
    /// SMS reçu ou envoyé sur le téléphone.
    SmsMessage(SmsInfo),
    /// Demande d'envoi d'un SMS depuis le PC.
    SmsSend { id: u64, address: String, body: String },
    /// Résultat d'une demande d'envoi, corrélé par `id`.
    SmsResult {
        id: u64,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// Proposition de transfert d'un fichier (envoyée par l'expéditeur, accepter avant tout envoi).
    FileOffer {
        id: u64,
        name: String,
        size: u64,
        mime: String,
        sha256: String,
    },
    /// Réponse du destinataire à une proposition de fichier.
    FileAccept { id: u64, accepted: bool },
    /// Bloc de données base64, numéroté à partir de 0.
    FileChunk { id: u64, seq: u64, data: String },
    /// Confirmation finale du destinataire après vérification de l'empreinte SHA-256.
    FileResult {
        id: u64,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// Annulation d'un transfert par l'une ou l'autre partie.
    FileCancel { id: u64, reason: String },
    /// Commande demandée par le téléphone pour agir sur le PC (liste blanche côté PC).
    PcCommand { command: String },
    /// Résultat d'une commande PC.
    PcCommandResult {
        command: String,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// Commande demandée par le PC pour agir sur le téléphone (préparation : sonnerie/verrouillage).
    PhoneCommand { command: String },
    /// Résultat d'une commande téléphone.
    PhoneCommandResult {
        command: String,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// Demande la liste des contacts.
    ContactsRequest,
    /// Liste de contacts (résumé).
    ContactsList { items: Vec<ContactInfo> },
    /// Demande la liste des événements d'agenda.
    CalendarRequest,
    /// Liste d'événements d'agenda (résumé).
    CalendarList { items: Vec<CalendarEventInfo> },
    /// Demande la liste des photos récentes.
    PhotosRequest,
    /// Liste de photos (métadonnées, sans binaire).
    PhotosList { items: Vec<PhotoInfo> },
    /// Demande une capture d'écran du téléphone (préparation).
    CaptureRequest,
    /// Résultat de capture (préparation).
    CaptureResult {
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mime: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        data: Option<String>,
    },
    /// Demande la liste des fichiers/dossiers du téléphone.
    FilesRequest,
    /// Liste de fichiers/dossiers (métadonnées).
    FilesList { items: Vec<FileEntry> },
    /// Demande la suppression d'un fichier/dossier.
    FilesDelete { path: String },
    /// Résultat de suppression.
    FilesDeleteResult {
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    /// Demande une position GPS au téléphone (corrélée par `id`).
    LocationRequest { id: u64 },
    /// Position obtenue sur le téléphone.
    LocationResult {
        id: u64,
        lat: f64,
        lon: f64,
        accuracy_m: f32,
        provider: String,
        timestamp_ms: u64,
    },
    /// Échec d'une demande de position (permission refusée, GPS coupé, délai dépassé).
    LocationError { id: u64, error: String },
    /// Active ou désactive le suivi périodique de position (intervalle en secondes).
    LocationWatch { enabled: bool, interval_sec: u32 },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeviceStatus {
    pub battery_percent: u8,
    pub storage_used_gb: f32,
    pub storage_total_gb: f32,
    pub wifi_connected: bool,
    pub bluetooth_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NotificationInfo {
    /// Identifiant Android de l'application (ex. `com.android.mms`), utilisé pour le filtrage.
    #[serde(default)]
    pub package: String,
    pub app: String,
    pub title: String,
    pub body: String,
    pub timestamp_ms: u64,
}

/// Un SMS (reçu ou envoyé), tel que lu dans la base téléphonique Android.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SmsInfo {
    pub id: u64,
    pub thread_id: u64,
    pub address: String,
    pub body: String,
    pub timestamp_ms: u64,
    pub outgoing: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ContactInfo {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub phone: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CalendarEventInfo {
    pub id: String,
    pub title: String,
    pub start_ms: u64,
    #[serde(default)]
    pub end_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PhotoInfo {
    pub id: String,
    pub name: String,
    pub date_ms: u64,
    #[serde(default)]
    pub size: u64,
}

/// Un fichier ou dossier présent sur le téléphone (métadonnées, sans contenu).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub is_dir: bool,
}

/// Sérialise un message en JSON.
pub fn encode(message: &Message) -> Result<String, serde_json::Error> {
    serde_json::to_string(message)
}

/// Désérialise un message JSON reçu sur le transport.
pub fn decode(raw: &str) -> Result<Message, serde_json::Error> {
    serde_json::from_str(raw)
}

/// Vérifie qu'un pair annonce une version de protocole compatible.
pub fn is_compatible(remote_version: u32) -> bool {
    remote_version == PROTOCOL_VERSION
}

/// Assainit un nom de fichier : retire les chemins, caractères de contrôle et caractères interdits.
/// À appliquer sur les deux plateformes avant toute écriture sur disque.
pub fn sanitize_file_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let mut out = String::new();
    for ch in base.chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let clean = out.trim().trim_start_matches('.');
    let truncated: String = clean.chars().take(MAX_FILE_NAME).collect();
    if truncated.is_empty() { "fichier".to_string() } else { truncated }
}

/// Génère un code d'appairage à 6 chiffres à partir d'une graine aléatoire.
///
/// La graine doit venir d'une source cryptographique (ex. `getrandom`) ;
/// cette fonction est déterministe pour être testable.
pub fn pairing_code_from_seed(seed: u64) -> String {
    format!("{:06}", seed % 1_000_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hello_round_trip() {
        let msg = Message::Hello { device_name: "Pixel 8".into(), protocol_version: PROTOCOL_VERSION };
        let raw = encode(&msg).unwrap();
        assert!(raw.contains("\"type\":\"hello\""));
        assert_eq!(decode(&raw).unwrap(), msg);
    }

    #[test]
    fn status_round_trip() {
        let msg = Message::Status(DeviceStatus {
            battery_percent: 78,
            storage_used_gb: 42.0,
            storage_total_gb: 128.0,
            wifi_connected: true,
            bluetooth_enabled: true,
        });
        assert_eq!(decode(&encode(&msg).unwrap()).unwrap(), msg);
    }

    #[test]
    fn resume_round_trip() {
        let msg = Message::Resume { token: "ab12".into() };
        assert_eq!(decode(&encode(&msg).unwrap()).unwrap(), msg);
    }

    #[test]
    fn pair_result_without_token_omits_field() {
        let raw = encode(&Message::PairResult { accepted: false, token: None }).unwrap();
        assert!(!raw.contains("token"));
    }

    #[test]
    fn notification_decodes_flat_fields() {
        let raw = r#"{"type":"notification","app":"SMS","title":"+33 6","body":"Code : 482910","timestamp_ms":1}"#;
        match decode(raw).unwrap() {
            Message::Notification(n) => {
                assert_eq!(n.app, "SMS");
                assert_eq!(n.body, "Code : 482910");
            }
            other => panic!("type inattendu : {other:?}"),
        }
    }

    #[test]
    fn filter_and_app_source_round_trip() {
        let filter = Message::NotificationFilter { allowed_packages: vec!["com.android.mms".into()] };
        assert_eq!(decode(&encode(&filter).unwrap()).unwrap(), filter);
        let source = Message::AppSource { package: "com.x".into(), app: "X".into() };
        assert_eq!(decode(&encode(&source).unwrap()).unwrap(), source);
    }

    #[test]
    fn sms_history_and_message_round_trip() {
        let sms = SmsInfo {
            id: 7,
            thread_id: 2,
            address: "+33612345678".into(),
            body: "On se voit à 18h ?".into(),
            timestamp_ms: 1_700_000_000_000,
            outgoing: false,
        };
        let raw = encode(&Message::SmsHistory { messages: vec![sms.clone()] }).unwrap();
        match decode(&raw).unwrap() {
            Message::SmsHistory { messages } => assert_eq!(messages, vec![sms.clone()]),
            other => panic!("type inattendu : {other:?}"),
        }
        assert_eq!(decode(&encode(&Message::SmsMessage(sms)).unwrap()).unwrap(), Message::SmsMessage(sms));
    }

    #[test]
    fn sms_sync_and_send_result_round_trip() {
        let sync = Message::SmsSync { enabled: true };
        assert_eq!(decode(&encode(&sync).unwrap()).unwrap(), sync);

        let send = Message::SmsSend { id: 9, address: "+33612345678".into(), body: "OK".into() };
        assert_eq!(decode(&encode(&send).unwrap()).unwrap(), send);

        let ok = Message::SmsResult { id: 9, ok: true, error: None };
        let raw = encode(&ok).unwrap();
        assert!(!raw.contains("error"));
        assert_eq!(decode(&raw).unwrap(), ok);
    }

    #[test]
    fn file_transfer_messages_round_trip() {
        let offer = Message::FileOffer {
            id: 42,
            name: "rapport.pdf".into(),
            size: 1_024,
            mime: "application/pdf".into(),
            sha256: "ab".repeat(32),
        };
        assert_eq!(decode(&encode(&offer).unwrap()).unwrap(), offer);
        assert_eq!(
            decode(&encode(&Message::FileAccept { id: 42, accepted: true }).unwrap()).unwrap(),
            Message::FileAccept { id: 42, accepted: true },
        );
        let chunk = Message::FileChunk { id: 42, seq: 0, data: "SGVsbG8=".into() };
        assert_eq!(decode(&encode(&chunk).unwrap()).unwrap(), chunk);
        assert_eq!(
            decode(&encode(&Message::FileCancel { id: 42, reason: "annulé".into() }).unwrap()).unwrap(),
            Message::FileCancel { id: 42, reason: "annulé".into() },
        );
        let res = Message::FileResult { id: 42, ok: false, error: Some("empreinte".into()) };
        assert_eq!(decode(&encode(&res).unwrap()).unwrap(), res);
    }

    #[test]
    fn sanitize_file_name_removes_paths_and_unsafe_chars() {
        assert_eq!(sanitize_file_name("C:\\Users\\bob\\..\\rapport:final?.pdf"), "rapport_final_.pdf");
        assert_eq!(sanitize_file_name("/etc/passwd"), "passwd");
        assert_eq!(sanitize_file_name("..."), "fichier");
        assert_eq!(sanitize_file_name("a".repeat(200).as_str()).len(), MAX_FILE_NAME);
    }

    #[test]
    fn rejects_unknown_type() {
        assert!(decode(r#"{"type":"inconnu"}"#).is_err());
    }

    #[test]
    fn version_check() {
        assert!(is_compatible(PROTOCOL_VERSION));
        assert!(!is_compatible(PROTOCOL_VERSION + 1));
    }

    #[test]
    fn pc_command_round_trip_and_whitelist() {
        let msg = Message::PcCommand { command: "lock".into() };
        assert_eq!(decode(&encode(&msg).unwrap()).unwrap(), msg);
        let res = Message::PcCommandResult { command: "lock".into(), ok: true, error: None };
        let raw = encode(&res).unwrap();
        assert!(!raw.contains("error"));
        assert_eq!(decode(&raw).unwrap(), res);
        assert!(is_allowed_pc_command("lock"));
        assert!(is_allowed_pc_command("media_play_pause"));
        assert!(!is_allowed_pc_command("rm_rf"));
    }

    #[test]
    fn phone_command_round_trip_and_whitelist() {
        let msg = Message::PhoneCommand { command: "ring".into() };
        assert_eq!(decode(&encode(&msg).unwrap()).unwrap(), msg);
        let res = Message::PhoneCommandResult { command: "ring".into(), ok: false, error: Some("non implémenté".into()) };
        assert_eq!(decode(&encode(&res).unwrap()).unwrap(), res);
        assert!(is_allowed_phone_command("ring"));
        assert!(is_allowed_phone_command("lock"));
        assert!(!is_allowed_phone_command("wipe"));
    }

    #[test]
    fn location_messages_round_trip() {
        let req = Message::LocationRequest { id: 17 };
        assert_eq!(decode(&encode(&req).unwrap()).unwrap(), req);
        let res = Message::LocationResult {
            id: 17,
            lat: 48.8566,
            lon: 2.3522,
            accuracy_m: 12.5,
            provider: "gps".into(),
            timestamp_ms: 1_700_000_000_000,
        };
        assert_eq!(decode(&encode(&res).unwrap()).unwrap(), res);
        let err = Message::LocationError { id: 17, error: "GPS désactivé".into() };
        assert_eq!(decode(&encode(&err).unwrap()).unwrap(), err);
        let watch = Message::LocationWatch { enabled: true, interval_sec: 300 };
        assert_eq!(decode(&encode(&watch).unwrap()).unwrap(), watch);
    }

    #[test]
    fn pairing_code_is_six_digits() {
        assert_eq!(pairing_code_from_seed(42), "000042");
        assert_eq!(pairing_code_from_seed(1_234_567).len(), 6);
    }
}
