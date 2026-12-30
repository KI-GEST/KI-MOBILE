//! Offre d'appairage affichée en QR code par le PC.
//!
//! Format de l'URI (les champs sont dans un ordre quelconque) :
//! `kimobile://pair?v=1&host=192.168.1.20&port=8765&code=123456&exp=1767085200000&fp=<sha256 hex>`
//!
//! - `code` : code à 6 chiffres, à usage unique, valable jusqu'à `exp` (ms epoch).
//! - `fp`   : empreinte SHA-256 du certificat TLS du PC, épinglée côté téléphone.

use crate::PROTOCOL_VERSION;
use std::fmt;

pub const SCHEME: &str = "kimobile://pair";
/// Durée de validité d'une offre : 2 minutes.
pub const DEFAULT_TTL_MS: u64 = 120_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairingOffer {
    pub host: String,
    pub port: u16,
    pub code: String,
    pub expires_at_ms: u64,
    pub cert_fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PairingError {
    BadScheme,
    UnsupportedVersion(u32),
    MissingField(&'static str),
    InvalidValue(&'static str),
}

impl fmt::Display for PairingError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PairingError::BadScheme => write!(f, "QR code non reconnu"),
            PairingError::UnsupportedVersion(v) => write!(f, "version de protocole non prise en charge : {v}"),
            PairingError::MissingField(name) => write!(f, "champ manquant : {name}"),
            PairingError::InvalidValue(name) => write!(f, "valeur invalide : {name}"),
        }
    }
}

impl std::error::Error for PairingError {}

impl PairingOffer {
    /// Construit l'URI à encoder dans le QR code.
    pub fn to_uri(&self) -> String {
        format!(
            "{SCHEME}?v={PROTOCOL_VERSION}&host={}&port={}&code={}&exp={}&fp={}",
            self.host, self.port, self.code, self.expires_at_ms, self.cert_fingerprint
        )
    }

    /// Lit et valide un URI scanné par le téléphone.
    pub fn from_uri(uri: &str) -> Result<Self, PairingError> {
        let (base, query) = uri.split_once('?').ok_or(PairingError::BadScheme)?;
        if base != SCHEME {
            return Err(PairingError::BadScheme);
        }

        let (mut version, mut host, mut port, mut code, mut exp, mut fp) = (None, None, None, None, None, None);
        for pair in query.split('&') {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            match key {
                "v" => version = Some(value),
                "host" => host = Some(value),
                "port" => port = Some(value),
                "code" => code = Some(value),
                "exp" => exp = Some(value),
                "fp" => fp = Some(value),
                _ => {}
            }
        }

        let version: u32 = version
            .ok_or(PairingError::MissingField("v"))?
            .parse()
            .map_err(|_| PairingError::InvalidValue("v"))?;
        if version != PROTOCOL_VERSION {
            return Err(PairingError::UnsupportedVersion(version));
        }

        let host = host.ok_or(PairingError::MissingField("host"))?;
        if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
            return Err(PairingError::InvalidValue("host"));
        }

        let port: u16 = port
            .ok_or(PairingError::MissingField("port"))?
            .parse()
            .map_err(|_| PairingError::InvalidValue("port"))?;

        let code = code.ok_or(PairingError::MissingField("code"))?;
        if code.len() != 6 || !code.chars().all(|c| c.is_ascii_digit()) {
            return Err(PairingError::InvalidValue("code"));
        }

        let expires_at_ms: u64 = exp
            .ok_or(PairingError::MissingField("exp"))?
            .parse()
            .map_err(|_| PairingError::InvalidValue("exp"))?;

        let fp = fp.ok_or(PairingError::MissingField("fp"))?;
        if fp.len() != 64 || !fp.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(PairingError::InvalidValue("fp"));
        }

        Ok(PairingOffer {
            host: host.to_string(),
            port,
            code: code.to_string(),
            expires_at_ms,
            cert_fingerprint: fp.to_ascii_lowercase(),
        })
    }

    pub fn is_expired(&self, now_ms: u64) -> bool {
        now_ms >= self.expires_at_ms
    }

    /// Vérifie le code saisi ou reçu : refusé si expiré ou différent.
    /// La comparaison ne dépend pas de la position du premier caractère faux.
    pub fn check_code(&self, submitted: &str, now_ms: u64) -> bool {
        !self.is_expired(now_ms) && constant_time_eq(self.code.as_bytes(), submitted.as_bytes())
    }
}

/// Crée une nouvelle offre avec un code aléatoire (source : getrandom, cryptographique).
pub fn new_offer(
    host: &str,
    port: u16,
    cert_fingerprint: &str,
    now_ms: u64,
) -> Result<PairingOffer, getrandom::Error> {
    let mut buf = [0u8; 4];
    getrandom::getrandom(&mut buf)?;
    let code = format!("{:06}", u32::from_le_bytes(buf) % 1_000_000);
    Ok(PairingOffer {
        host: host.to_string(),
        port,
        code,
        expires_at_ms: now_ms + DEFAULT_TTL_MS,
        cert_fingerprint: cert_fingerprint.to_ascii_lowercase(),
    })
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    const FP: &str = "ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12";

    fn sample() -> PairingOffer {
        PairingOffer {
            host: "192.168.1.20".into(),
            port: 8765,
            code: "123456".into(),
            expires_at_ms: 1_000,
            cert_fingerprint: FP.into(),
        }
    }

    #[test]
    fn uri_round_trip() {
        let offer = sample();
        assert_eq!(PairingOffer::from_uri(&offer.to_uri()).unwrap(), offer);
    }

    #[test]
    fn rejects_other_scheme() {
        assert_eq!(PairingOffer::from_uri("https://exemple.fr?v=1"), Err(PairingError::BadScheme));
    }

    #[test]
    fn rejects_unsupported_version() {
        let uri = sample().to_uri().replace("v=1", "v=2");
        assert_eq!(PairingOffer::from_uri(&uri), Err(PairingError::UnsupportedVersion(2)));
    }

    #[test]
    fn rejects_missing_code() {
        let uri = sample().to_uri().replace("&code=123456", "");
        assert_eq!(PairingOffer::from_uri(&uri), Err(PairingError::MissingField("code")));
    }

    #[test]
    fn rejects_bad_code_and_fingerprint() {
        let bad_code = sample().to_uri().replace("123456", "12345a");
        assert_eq!(PairingOffer::from_uri(&bad_code), Err(PairingError::InvalidValue("code")));

        let bad_fp = sample().to_uri().replace(FP, "xyz");
        assert_eq!(PairingOffer::from_uri(&bad_fp), Err(PairingError::InvalidValue("fp")));
    }

    #[test]
    fn rejects_host_with_injection_characters() {
        let uri = sample().to_uri().replace("192.168.1.20", "evil.com/../x");
        assert_eq!(PairingOffer::from_uri(&uri), Err(PairingError::InvalidValue("host")));
    }

    #[test]
    fn check_code_accepts_right_code_before_expiry() {
        assert!(sample().check_code("123456", 999));
    }

    #[test]
    fn check_code_refuses_expired_offer() {
        assert!(!sample().check_code("123456", 1_000));
    }

    #[test]
    fn check_code_refuses_wrong_code() {
        assert!(!sample().check_code("123457", 0));
        assert!(!sample().check_code("12345", 0));
    }

    #[test]
    fn new_offer_has_six_digits_and_ttl() {
        let offer = new_offer("192.168.1.20", 8765, FP, 5_000).unwrap();
        assert_eq!(offer.code.len(), 6);
        assert!(offer.code.chars().all(|c| c.is_ascii_digit()));
        assert_eq!(offer.expires_at_ms, 5_000 + DEFAULT_TTL_MS);
        assert!(PairingOffer::from_uri(&offer.to_uri()).is_ok());
    }
}
