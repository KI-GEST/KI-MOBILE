# KI-MOBILE

> Gérez et contrôlez un téléphone Android depuis un PC Windows, et inversement, depuis une seule interface.

**Version :** 0.2.53
**Dernière génération :** 2027-01-01 21:48
**Statut :** prototype fonctionnel côté PC. L'application Android est compilée (`assembleDebug`) mais **pas encore testée sur un téléphone réel**.

KI-MOBILE relie un PC Windows et un téléphone Android dans les deux sens. Le PC pilote le téléphone (état, notifications, SMS, fichiers, miroir d'écran). Le téléphone pilote le PC (souris, clavier, présentation, verrouillage).

![Maquette de l'interface](design/mockup.svg)

## Sommaire

- [État d'avancement](#état-davancement)
- [Fonctionnalités](#fonctionnalités)
- [Architecture](#architecture)
- [Stack technique](#stack-technique)
- [Appairage, reconnexion et sécurité](#appairage-reconnexion-et-sécurité)
- [Structure du dépôt](#structure-du-dépôt)
- [Installation et lancement](#installation-et-lancement)
- [Tests](#tests)
- [Limites connues](#limites-connues)
- [Feuille de route](#feuille-de-route)
- [Licence](#licence)

## État d'avancement

| Composant | État |
|---|---|
| Cœur partagé (Rust) : protocole, messages, validation | Implémenté, **13 tests** |
| Bureau (Electron + React) : accueil, QR code, serveur wss, tableau de bord, notifications, SMS, fichiers, reconnexion, découverte | Implémenté, **22 tests** passent |
| Android (Kotlin + Compose) : scan QR, connexion épinglée, état, notifications, SMS, fichiers, contacts/agenda/photos, miniatures, appels | Implémenté, **compilé (assembleDebug), à valider sur téléphone** |
| Miroir d'écran, télécommande | Miroir direct ADB (USB/Wi-Fi, `screencap`), démarrage automatique dès qu'un appareil est détecté, image en direct en haut à droite de l'accueil et dans « Miroir écran » ; contrôle clavier/souris non implémenté |
| Connexion USB (ADB) | Détection ADB côté PC, redirection de port USB (`forward`/`reverse`), `adb connect` / `adb pair` | Base PC implémentée |

## Fonctionnalités

### Depuis le PC (Windows)

| Domaine | Fonctionnalité | État |
|---|---|---|
| Accueil | Appairage, état de la connexion, accès rapide | Fait |
| Appairage | QR code à usage unique (valable 2 minutes) **ou appairage Bluetooth RFCOMM ou USB (ADB)** (MAC + code à 6 chiffres) | Fait |
| Reconnexion | Reconnexion automatique du téléphone déjà appairé après redémarrage ou changement de réseau (multi-adresses + mDNS), QR code personnalisé | Fait |
| Découverte | Annonce du PC sur le réseau local (`_kimobile._tcp`) | Fait |
| Tableau de bord | Batterie, stockage, Wi-Fi, Bluetooth (toutes les 5 s) et latence ping/pong | Fait |
| Notifications | Réception des notifications : bascule « Toutes les notifications » (copie intégrale, quelles que soient les applications) ou choix des applications autorisées ; recherche, filtre par application, compteur de non lues et effacement ; affichage d'un toast style Windows 11 en bas à droite à chaque notification reçue (et notification Windows native si la fenêtre est masquée) | Fait |
| Messagerie | Lecture et envoi de SMS **affichés automatiquement** dès la connexion (permissions Android demandées au premier lancement, désactivable dans la page Messagerie) ; WhatsApp et Telegram à faire | Fait (SMS) |
| Fichiers | Envoi et réception de fichiers dans les deux sens, avec acceptation explicite et vérification SHA-256 ; **navigation dans tous les dossiers du téléphone et suppression** (double canal : ADB `ls -R`/`rm` et protocole PC↔APK `files_request`/`files_list`/`files_delete`, liste fusionnée et dédupliquée) | Fait |
| Miroir d'écran | Affichage en direct de l'écran via ADB (`screencap`), démarrage automatique dès détection d'un appareil USB ou Wi-Fi ; image affichée **en haut à droite de l'accueil** (cliquable pour ouvrir « Miroir écran ») et dans la vue Miroir | Partiel (clavier/souris non implémentés) |
| Capture | Bouton de capture d'écran du téléphone ; sur les appareils où `MediaProjection` n'est pas disponible, le téléphone renvoie le message clair « Capture d'écran non disponible sur cet appareil pour le moment » | Partiel (message de repli) |
| Données personnelles | Contacts, agenda et photos (envoi automatique après autorisation, jusqu'à 500 photos) ; photos avec miniatures ; clic sur une photo → aperçu centré en taille réelle, téléchargement (« Enregistrer sous ») et suppression sur le téléphone (confirmation système Android 11+ via `MediaStore.createDeleteRequest`, résultat renvoyé au PC) ; formats JPEG/PNG/WebP/GIF ouverts tels quels, **HEIC/HEIF transcodés en JPEG avec correction de l’orientation EXIF** côté téléphone | Fait (permissions requises) |
| Appels | Appeler un contact depuis le PC (recherche par **nom ou numéro**, accents/espaces ignorés), ou composer n’importe quel numéro avec un **pavé numérique centré** (touches avec lettres, `+`, `⌫`, `Vider` ; l’appel part du téléphone) ; numéros normalisés (espaces, insécables, tirets, parenthèses, `*#`, pauses) ; lancement fiable en arrière-plan (superposition ou notification plein écran) ; fenêtre Windows « appel entrant » avec décrocher / refuser, et « raccrocher » pendant la communication | Fait (permissions requises) |
| Verrouillage à distance | Bouton **Verrouiller / Déverrouiller** dans le bandeau de statut de l’accueil (près de « Téléphone connecté » / « Miroir direct actif ») : commande protocole `lock`/`unlock` avec confirmation du téléphone. Le verrouillage immédiat passe par l’**administrateur d’appareil** (activation guidée dans l’APK) ; le déverrouillage réveille l’écran et ferme le keyguard (le code PIN/schéma reste demandé par Android) | Fait (admin/overlay à activer) |
| Réglages | Volume, luminosité, Wi-Fi et Bluetooth du téléphone | À faire |
| Paramètres PC | Démarrage automatique avec Windows (on/off), thème clair/sombre | Fait |
| Installation | Installateur Windows (Inno Setup) + version portable (.exe) | Fait |
| Sécurité | Localisation du téléphone (GPS) sur carte ; verrouillage/déverrouillage à distance | Fait (à la demande + suivi optionnel) |
| Presse-papier | Synchronisation entre les deux appareils | À faire |

### Depuis le téléphone (Android)

| Fonctionnalité | Description | État |
|---|---|---|
| Appairage | Scan du QR code **ou appairage Bluetooth RFCOMM** (ou USB (ADB), jumelez le PC une fois dans les réglages Bluetooth) | Implémenté, à valider |
| SMS | Historique récent, nouveaux SMS et envoi demandé par le PC | Implémenté, à valider |
| Reconnexion | Connexion automatique au PC déjà appairé (adresses mémorisées, mDNS, changement d'adresse sans QR) | Implémenté, à valider |
| État | Envoi de la batterie, du stockage, du Wi-Fi et du Bluetooth toutes les 5 s | Implémenté, à valider |
| Notifications | Transfert de **toutes les notifications** (mode par défaut) ou des seules applications autorisées par le PC ; seul le nom des autres applications est signalé dans ce dernier cas (accès à autoriser dans les réglages) | Implémenté, à valider |
| Fichiers | Envoi d'un fichier choisi vers le PC et réception d'un fichier du PC après confirmation | Implémenté, à valider |
| Télécommande | Verrouillage du PC / commandes média (base protocole) | Implémenté (base), à valider |
| Appels | État de l’appel transmis au PC (sonnerie / communication), décrocher ou refuser depuis le PC, appel d’un numéro demandé par le PC ; numéros normalisés et lancement via notification si l’app est en arrière-plan | Implémenté, à valider |
| Verrouillage | Réception des commandes `lock` (DevicePolicyManager.lockNow après activation administrateur) et `unlock` (réveil + fermeture du keyguard via activité dédiée / notification) | Implémenté, à valider |
| Streaming | Diffusion audio et vidéo du PC vers le téléphone | À faire |

## Architecture

```mermaid
flowchart LR
    subgraph PC["PC Windows"]
        UI["Interface Electron + React + TypeScript"]
        MAIN["Processus principal : serveur wss, appareils de confiance"]
        CORE1["Cœur Rust (protocole)"]
        UI <-->|"IPC sécurisé"| MAIN
        MAIN --> CORE1
    end
    subgraph AND["Téléphone Android"]
        APP["Application Kotlin + Jetpack Compose"]
        NOTIF["Service d'écoute des notifications"]
        SMS["Lecteur / envoyeur SMS"]
        FILES["Pont de transfert de fichiers"]
        CORE2["Client OkHttp (wss épinglé)"]
        APP --> CORE2
        NOTIF --> CORE2
        SMS --> CORE2
        FILES --> CORE2
    end
    CORE2 <-->|"WebSocket TLS : appairage, état, notifications, SMS, fichiers"| MAIN
    UI <-.->|"WebRTC : flux du miroir (à venir)"| APP
```

## Stack technique

| Couche | Technologie |
|---|---|
| Bureau | Electron, React, TypeScript, Vite |
| Serveur PC | Node.js, `ws` (WebSocket TLS), `node-forge` (certificat) |
| Mobile | Kotlin, Jetpack Compose, OkHttp, Google Play services (scan QR), service de notifications Android |
| Cœur partagé | Rust (protocole, validation), prévu pour FFI |
| Transport | WebSocket TLS (appairage, état, notifications, SMS, fichiers), WebRTC (flux, à venir) |

## Appairage, reconnexion et sécurité

**Premier appairage**

1. Le PC génère un code à 6 chiffres et un QR code `kimobile://pair?...`, valables **2 minutes**.
2. Le téléphone scanne le QR code. Il récupère l'adresse du PC, le port (8765), le code et l'empreinte du certificat.
3. Le téléphone ouvre une connexion `wss://` et **n'accepte que le certificat dont l'empreinte SHA-256 correspond** à celle du QR code.
4. Il envoie le code. Le PC le vérifie en temps constant et renvoie la confirmation, accompagnée d'un **jeton d'appareil**.
5. Le code est **à usage unique**. Après **3 codes faux**, l'offre est annulée.

**Appairage Bluetooth (Windows ↔ Android)**

- Dans « Appairer un téléphone » sur le PC, choisissez **« Bluetooth »** : le PC compile (une seule fois, via `csc.exe` du .NET Framework) et lance un pont RFCOMM (`BtRfcommBridge.exe`) qui publie le service `7b6f2f6a-5f8d-4d8f-9a2f-1a2b3c4d5e61` et relie les octets au serveur d'appairage local via WebSocket. Il affiche l'**adresse MAC du PC**, le **canal RFCOMM** et un **code à 6 chiffres** (2 minutes).
- Jumelez une fois le PC et le téléphone (authentification Bluetooth / appairage système). Si Android propose **« Jumeler »**, choisissez-le ; **« Connecter »** dans les réglages Bluetooth Android tente les profils audio/téléphone qu'un PC Windows n'offre pas et affiche « Connexion impossible » : ce message est normal et n'empêche pas KI-MOBILE de fonctionner.
- Dans KI-MOBILE sur le téléphone : **« Appairer via Bluetooth »**, choisissez le PC jumelé (ou saisissez son adresse MAC), le code à 6 chiffres et laissez le canal à `0` (détection SDP automatique ; saisissez le canal affiché sur le PC, généralement `4`, si la détection échoue). Le téléphone ouvre un socket RFCOMM et le même protocole JSON que sur `wss`, sans adresse IP.
- Après l'appairage, le téléphone mémorise la cible `bt:<MAC>` et se reconnecte automatiquement par Bluetooth au démarrage : le PC réactive l'écoute RFCOMM dès son lancement dès qu'un appareil appairé en Bluetooth est connu.
- Une offre Bluetooth active n'est pas écrasée par l'appairage automatique du téléphone sur le réseau local : le code affiché sur le PC reste valide (corrige « code refusé par le PC » quand le téléphone est aussi détecté sur le Wi‑Fi).
- L'appairage Bluetooth ne supprime pas l'empreinte TLS déjà connue : le téléphone peut ensuite se reconnecter en Wi‑Fi (QR code / adresse mémorisée) sans erreur « empreinte du certificat inattendue ».
- Après l'appairage Bluetooth, la session reste ouverte (le PC et le téléphone échangent ensuite statut, fichiers, notifications, commandes…) ; si le PC ferme la connexion RFCOMM/WSS, le téléphone passe hors ligne.

**Choix du type de connexion (USB / Wi‑Fi / Bluetooth)** : dans « Appairer un téléphone » sur le PC, l'utilisateur choisit le type de connexion : **Wi‑Fi / LAN (QR code)**, **Bluetooth** ou **USB (ADB)**. Côté téléphone, les entrées équivalentes sont « Scanner le QR », « Appairer via Bluetooth » et « Appairer via USB (ADB) ». Le mode USB (ADB) propose les instructions : branchez le téléphone en USB, activez le débogage USB, puis jumelez via `adb pair <ip> <code>` (voir « Configuration ADB » sur la page Accueil, puis la vue Miroir écran).

**Reconnexion**

- Le téléphone mémorise **toutes les adresses connues du PC** (maison, travail, VPN/Tailscale, nom d'hôte), le port, l'empreinte et le jeton. Au lancement, il essaie rapidement chaque adresse et la découverte locale `_kimobile._tcp`, sans nouveau scan du QR code.
- Le PC ne garde que l'empreinte SHA-256 du jeton, dans `devices.json` (dossier de données de l'application).
- « Dissocier le téléphone » sur le PC révoque le jeton. Le téléphone doit alors scanner à nouveau.

**Changer de réseau (maison ↔ travail) sans rescanner le QR**

1. **Même réseau local ou Wi-Fi partagé** : l'annonce mDNS `_kimobile._tcp` permet au téléphone de retrouver automatiquement la nouvelle IP du PC (le pare-feu ouvre aussi UDP 5353). Aucune manipulation.
2. **Réseaux différents** : les deux appareils doivent pouvoir se joindre via un VPN (par ex. Tailscale installé sur le PC *et* le téléphone, tous deux sur le même tailnet). Sur le téléphone, touchez **« Changer l'adresse du PC »** et saisissez l'IP ou le nom d'hôte Tailscale actuel du PC : le jeton et l'empreinte mémorisés restent valides, **pas besoin de QR code**. L'adresse est ajoutée à la liste des adresses connues pour les fois suivantes.
3. Pour créer un QR code avec une adresse précise (IP VPN ou nom d'hôte), le dialogue **« Appairer un téléphone »** du PC propose un champ « Adresse personnalisée » en plus de la liste des interfaces réseau.

La sécurité est inchangée : chaque adresse est vérifiée par l'**empreinte TLS épinglée** et le **jeton**, jamais par l'IP.

**Points de vigilance**

- Le certificat TLS est auto-signé et créé au premier lancement du PC.
- Côté Android, le jeton est chiffré avec une clé AES de l'Android Keystore.
- Les notifications sont transférées **toutes par défaut** (bascule « Toutes les notifications » sur la page Notifications), y compris celles déjà affichées sur le téléphone lors de la connexion ou de l'activation de l'accès. Si vous la désactivez, seules les applications explicitement autorisées depuis le PC sont transmises ; le téléphone envoie alors le nom des autres applications, sans leur contenu.
- **SMS** : l'accès est **activé par défaut** sur le PC pour afficher les messages automatiquement ; le bouton « Désactiver l'accès aux SMS » de la page **Messagerie** permet de le couper à tout moment (les SMS mémorisés sont alors effacés). Sur le téléphone, les permissions `READ_SMS` / `SEND_SMS` sont demandées automatiquement au premier lancement. Le PC impose aussi le filtre côté serveur ; le jeton d'envoi confirme la prise en charge par Android, pas la livraison par l'opérateur.
- **Fichiers** : chaque fichier entrant exige une **acceptation explicite** (boîte de dialogue sur le téléphone, bouton « Accepter » sur le PC). Les blocs circulent sur la session `wss` déjà authentifiée, limités à **25 Mio** par fichier, avec **nom assaini** (chemins et caractères dangereux retirés) et **empreinte SHA-256 vérifiée** avant l'écriture. Les fichiers reçus sont enregistrés dans `Téléchargements/KI-MOBILE` de chaque côté, sans écraser les fichiers existants.
- **Appels** : l’appel part toujours du **téléphone** (le PC ne fait que demander l’appel). Il faut autoriser « Les appels » sur le téléphone (`CALL_PHONE`, `READ_PHONE_STATE`, `READ_CALL_LOG`, `ANSWER_PHONE_CALLS`) depuis la page **Autorisations** de l’application Android. Les numéros sont normalisés des deux côtés (espaces, espaces insécables, tirets, points, parenthèses ; `*`, `#` et pauses `,`/`;` acceptés). Quand l’APK est en arrière-plan, Android 10+ peut bloquer le lancement direct de l’activité d’appel : KI-MOBILE demande alors la permission **Superposition** (`SYSTEM_ALERT_WINDOW`, bouton dédié dans les réglages de l’APK) ou, à défaut, poste une **notification d’appel** à toucher pour lancer l’appel. La fenêtre Windows d’appel entrant s’affiche au-dessus des autres fenêtres ; elle ne fonctionne que si le téléphone reste connecté.
- **Verrouillage/déverrouillage à distance** : le bouton de l’accueil envoie `lock`/`unlock` et n’affiche le nouvel état qu’après confirmation du téléphone. `lock` utilise `DevicePolicyManager.lockNow()` : l’**administrateur d’appareil KI-MOBILE** doit être activé une fois via le bouton « Activer le verrouillage à distance » de la page Accueil Android (ou de l’onboarding). Le receiver déclare la politique `<force-lock />` (`USES_POLICY_FORCE_LOCK`), indispensable pour `lockNow()` : après une mise à jour qui modifie cette déclaration, toucher « Activer le verrouillage à distance (réactiver) » et accepter à nouveau l’écran système. `unlock` réveille l’écran et appelle `KeyguardManager.requestDismissKeyguard` : il supprime un verrouillage par glissement, mais un code PIN/schéma/mot de passe sécurisé reste exigé par Android (aucune application tierce ne peut le contourner). Comme pour les appels, le lancement de l’activité de déverrouillage en arrière-plan nécessite la superposition ou passe par une notification.
- **Mode batterie** : l’APK demande une seule fois à ignorer les optimisations de batterie (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) pour garder la connexion d’arrière-plan active.
- Au premier lancement, l'exe s'**autorise lui-même dans le pare-feu Windows** (règles entrantes TCP 8765 pour `wss` et UDP 5353 pour mDNS, une seule invitation UAC ; si elle est refusée, on ne la redemande plus et les règles doivent être ajoutées manuellement).
- L'application se lance **automatiquement au démarrage de Windows** (modifiable dans la page **Paramètres** du PC). L'installateur propose aussi cette option.
- La découverte réseau ne fait que retrouver l'adresse du PC. Le téléphone n'accepte le PC que si son empreinte de certificat correspond à celle mémorisée lors de l'appairage.
- L'exécutable Windows n'est pas signé : SmartScreen le signale au premier lancement.

## Structure du dépôt

```
ki-mobile/
├── design/        # Maquettes (mockup.svg)
├── desktop/       # Electron + React + TypeScript
│   ├── electron/  # Processus principal : appairage, certificat, serveur wss, fichiers
│   ├── src/       # Interface : accueil, miroir, notifications, messages, fichiers
│   ├── shared/    # Types du protocole côté interface
│   └── test/      # Tests de l'appairage, de la reconnexion et des messages
├── android/       # Kotlin + Jetpack Compose (scan, client wss, état, notifications, SMS, fichiers)
├── core/          # Cœur Rust : protocole et validation
├── archives/      # Anciens exécutables découpés en .bin, classés par version
└── docs/          # Notes techniques
```

## Installation et lancement

### Prérequis

- **Bureau** : Node.js 22 (ou plus récent) et npm. Sous Windows, aucun outil supplémentaire.
- **Cœur Rust** (optionnel) : toolchain Rust stable, via rustup.
- **Android** : Android Studio, JDK 17, SDK Android 34. Taille minimale : Android 8.0 (API 26).

### Bureau (Windows)

Dans PowerShell, placez-vous dans le dossier `desktop` puis lancez :

```powershell
npm.cmd install     # première fois seulement
npm.cmd start       # compile et lance l'application
npm.cmd run dist    # produit l'exécutable portable dans release\
```

Si `npm.cmd` est bloqué, lancez une fois `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

`Generer.txt` (à la racine) **incrémente automatiquement la version** (patch), synchronise `package.json`, `Cargo.toml`, `build.gradle.kts`, l'interface et ce `README.md`, archive les anciens `.bin` dans `archives/<version>/`, enchaîne l'installation et le build, puis produit `KI-MOBILE-<version>-partie0{0,1,2}.bin` à la racine avec vérification SHA-256 de la reconstitution.

Pour reconstituer l'exécutable à partir des trois parties, placez-les dans le même dossier puis lancez :

```cmd
copy /b KI-MOBILE-<version>-partie00.bin+KI-MOBILE-<version>-partie01.bin+KI-MOBILE-<version>-partie02.bin KI-MOBILE-<version>.exe
```

Dans l'application, ouvrez « Appairer un téléphone » pour afficher le QR code.

### Cœur Rust

```bash
cd core
cargo test
```

### Android

Ouvrez le dossier `android/` dans Android Studio, puis lancez `Build > Make Project`. Exécutez ensuite l'application sur un téléphone, avec le téléphone et le PC sur le même réseau Wi-Fi.

**Signature** : le release est signé avec `android/keystore/kimobile.jks` (paramètres dans `android/keystore.properties`, tous deux **non versionnés** — à conserver précieusement, sinon les mises à jour ne pourront pas être installées par-dessus). Sans ce fichier, le build release retombe sur la signature de debug.

Après le scan, touchez « Autoriser la lecture des notifications » et activez KI-MOBILE dans la liste des accès aux notifications. Sur le PC, page **Notifications**, tout est copié par défaut (bascule « Toutes les notifications ») ; si vous la désactivez, autorisez ensuite les applications voulues : tant qu'une application n'est pas autorisée, son contenu ne quitte pas le téléphone.

Pour la messagerie SMS, accordez `READ_SMS` / `SEND_SMS` sur le téléphone (demande automatique au premier lancement) : les 200 derniers SMS sont alors transférés automatiquement à chaque connexion, puis les nouveaux. L'interrupteur de la page **Messagerie** du PC permet de désactiver l'accès (ce qui efface les SMS mémorisés).

Pour les fichiers, utilisez « Envoyer un fichier au PC » sur le téléphone ou « Envoyer un fichier au téléphone » dans la page **Fichiers** du PC. Le destinataire doit accepter chaque fichier ; les fichiers reçus arrivent dans `Téléchargements/KI-MOBILE`.

## Tests

| Partie | Commande | Résultat attendu |
|---|---|---|
| Cœur Rust | `cargo test` (dans `core/`) | 13 tests |
| Bureau | `npm test` (dans `desktop/`) | 22 tests |
| Android | `./gradlew test` (dans `android/`) | Tests JUnit : QR code, empreinte, protocole, SMS et fichiers |

Les tests du bureau se connectent au vrai serveur wss, avec épinglage de l'empreinte, comme le fera le téléphone. Ils couvrent l'appairage, la reconnexion, la révocation, le statut, la latence, le filtrage des notifications, la synchronisation / l'envoi de SMS et les transferts de fichiers dans les deux sens (blocs, nom assaini, refus, empreinte SHA-256 incorrecte).

## Limites connues

- **Android non validé sur téléphone** : le code compile (`assembleDebug` / `assembleRelease` signé) mais n'a pas encore été testé sur un appareil réel.
- **Test réel non fait** : aucun téléphone n'a encore été utilisé avec le PC.
- **Réseaux totalement séparés** : la découverte mDNS fonctionne sur le réseau local ; si le PC et le téléphone sont sur deux réseaux sans VPN commun (Tailscale), il faut saisir manuellement l'adresse joignable du PC sur le téléphone (sans QR code) ou utiliser un VPN.
- **Pas de file d'attente** : les notifications reçues pendant une déconnexion et déjà effacées du volet ne sont pas rattrapées ; celles encore affichées sont renvoyées à la reconnexion.
- **Fichiers** : un seul transfert à la fois, pas de reprise après coupure ; l'encodage JSON/base64 ajoute environ 33 % de surcharge et le fichier est chargé en mémoire (limite 25 Mio). Le dépôt de fichier (glisser-déposer) est disponible côté PC ; le choix passe aussi par une boîte de dialogue.
- **SMS** : pas de MMS ni d'accusé de livraison opérateur ; l'observateur Android ne relaie les nouveaux SMS que lorsque l'application est ouverte. L'usage de `READ_SMS` / `SEND_SMS` est soumis à la politique de Google Play (déclaration d'usage requise avant publication).

## Feuille de route

- [x] Appairage par QR code (PC et Android, code à usage unique, certificat épinglé) et par Bluetooth RFCOMM ou USB (ADB)
- [x] Reconnexion automatique par jeton d'appareil
- [x] Page d'accueil du bureau
- [x] Tableau de bord (batterie, stockage, Wi-Fi, Bluetooth)
- [x] Réception des notifications du téléphone
- [x] Filtre des notifications par application (refusé par défaut)
- [ ] Validation de l'appairage et des notifications sur un vrai téléphone (smoke test protocole OK côté PC ; test réel à faire par l’utilisateur)
- [x] Découverte automatique du PC sur le réseau
- [x] Stockage chiffré du jeton côté Android
- [x] Messagerie SMS (lecture et envoi, affichage automatique dès la connexion, désactivable)
- [x] Messagerie WhatsApp / Telegram — discussions regroupées à partir des notifications (sans envoi : pas d’API officielle, pas d’historique complet)
- [x] Transfert de fichiers bidirectionnel
- [x] Miroir d'écran (direct USB/ADB par captures successives, écran réel du téléphone) ; démarrage automatique dès détection ADB et image de l'écran en haut à droite de la page Accueil ; contrôle clavier/souris non implémenté
- [x] Télécommande du PC depuis Android — base : verrouillage PC + touches média/volume (liste blanche), bouton Android
- [x] Contacts, agenda et photos (protocole + vues PC + requêtes Android ; miniatures pour les photos ; aperçu, téléchargement et suppression d’une photo)
- [x] Notifications améliorées (recherche, filtre par application, compteur de non lues, effacement)
- [x] Appels depuis le PC (appel d’un contact, fenêtre Windows décrocher / refuser / raccrocher)
- [x] Pavé numérique sur le PC pour appeler n’importe quel numéro
- [x] Toutes les notifications copiées sur le PC (bascule, apps différentes d’un téléphone à l’autre)
- [x] Photos HEIC/HEIF ouvertes depuis le PC (transcodage JPEG côté téléphone)
- [x] Auto-autorisation de l’exe dans le pare-feu Windows (TCP 8765 + UDP 5353 mDNS, UAC unique)
- [x] Reconnexion sans rescan QR après changement de réseau (multi-adresses, mDNS, saisie manuelle de l’adresse du PC)
- [x] Miroir en direct automatique en haut à droite de l’accueil, SMS affichés automatiquement, correction du filtre « Toutes les notifications » côté serveur PC
- [x] Installateur Windows : fermeture automatique de l’ancienne version avant mise à jour ; détection APK ouvert sur le réseau local et appairage/reconnexion automatique (mDNS, même réseau)
- [x] Miroir écran : contrôle ADB (USB/Wi-Fi) depuis la page Miroir (tap/swipe, touches, texte, ouvrir/fermer apps)
- [x] Fenêtre d’appel flottante sans barre système : nom appelant + durée de communication, boutons Décrocher/Refuser/Raccrocher redimensionnés pour tenir dans la fenêtre
- [x] APK : demande d’autorisations au premier démarrage, notification Android demandée, service foreground pour éviter la coupure en arrière-plan, demande d’ignorer les optimisations de batterie
- [x] Icône unique exe + APK (icône adaptative Android) et **APK signé** (keystore du projet)
- [x] Fichiers du téléphone : navigation dans tous les dossiers et suppression via ADB (`ls -R`/`rm`) **et** via le protocole PC↔APK (`files_request`/`files_list`/`files_delete`), listes fusionnées sur la page Fichiers
- [x] Photos : plafond relevé de 60 à 500 ; aperçu centré, suppression confirmée (`photos_delete_result`, `MediaStore.createDeleteRequest`), orientation EXIF corrigée pour les HEIC transcodés ; Capture : message explicite « non disponible sur cet appareil » en l’absence de MediaProjection
- [x] Bouton **Verrouiller/Déverrouiller** à côté de « Téléphone connecté » sur l’accueil bureau (commande `lock`/`unlock` confirmée) ; côté APK : verrouillage administrateur (`lockNow`), réveil + keyguard, superposition et notification de secours
- [x] Appels Contacts : recherche par nom ou numéro, pavé numérique centré avec design dédié, numéros normalisés (formats opérateur, `*#`, pauses) et lancement d’appel fiabilisé en arrière-plan (superposition / notification plein écran / activité relais)
- [x] Localisation du téléphone sur carte (GPS/réseau, à la demande + suivi périodique optionnel) avec actions de sécurité (verrouiller/déverrouiller, sonnerie)
- [x] Connexion USB (ADB) — base PC : détection des appareils, `adb forward` / `reverse` (port 8765)
- [x] Notifications du téléphone affichées sur le PC en toast style Windows 11 (icône/nom de l’app, avatar, titre, texte, « Ouvrir » / « Ignorer », fermeture auto après 5 s) + notification Windows native quand la fenêtre est masquée
- [x] Design Windows 11 Fluent sur le bureau (verre dépoli 20 px, accent `#0078D4`, apparition en cascade des cartes et tuiles, halo discret sur la pastille connectée, `prefers-reduced-motion`) et Material 3 Expressive sur l’APK (couleurs dynamiques Android 12+, formes arrondies, `Crossfade`/`AnimatedVisibility` à ressort, retour haptique à l’appairage)
- [x] Menu « Localisation » : position GPS du téléphone sur carte Leaflet/OpenStreetMap (à la demande + suivi optionnel), coordonnées/précision, verrouiller/déverrouiller et sonnerie à distance

## Licence

À définir.
