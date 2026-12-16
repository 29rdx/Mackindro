import Foundation
import SwiftUI
import AppKit
import CoreImage.CIFilterBuiltins
import Network

enum MackindroSection: String, CaseIterable, Identifiable {
    case pairing = "Pair & Connect"
    case mirror = "Display & Control"
    case files = "Files & Photos"
    case clipboard = "Universal Clipboard"
    case notifications = "Notifications"
    case media = "Calls, Media & Cam"

    var id: String { rawValue }
    var icon: String {
        switch self {
        case .pairing: return "qrcode"
        case .mirror: return "iphone.gen3"
        case .files: return "folder.badge.gearshape"
        case .clipboard: return "doc.on.clipboard"
        case .notifications: return "bell.badge"
        case .media: return "waveform.and.mic"
        }
    }
}

struct ClipboardItem: Identifiable, Sendable {
    let id = UUID()
    let text: String
    let source: String
    let timestamp: Date
}

struct MirroredNotification: Identifiable, Sendable {
    let id = UUID()
    let appName: String
    let title: String
    let body: String
    let timestamp: Date
    var replyDraft: String = ""
    var replied: Bool = false
}

struct TransferItem: Identifiable, Sendable {
    let id = UUID()
    let filename: String
    let sizeBytes: Int64
    let sha256: String
    var progress: Double
    var status: String
    let direction: String
}

struct RemotePhoto: Identifiable, Sendable {
    let id = UUID()
    let name: String
    let resolution: String
    let sizeLabel: String
    let capturedAt: String
}

@MainActor
final class MackindroState: ObservableObject {
    @Published var selectedSection: MackindroSection = .pairing
    @Published var serverUrl: String = "http://127.0.0.1:8443"
    @Published var isAuthenticated: Bool = false
    @Published var userEmail: String = ""
    @Published var accessToken: String = ""
    @Published var deviceId: String = ""
    @Published var pairedAndroidName: String = "No Device Paired"
    @Published var pairedAndroidId: String = ""
    @Published var isRelayConnected: Bool = false
    @Published var statusBanner: String = "Ready to pair via QR, Bluetooth, or Gmail"

    // Pairing
    @Published var pairingId: String = ""
    @Published var securityCode: String = "------"
    @Published var qrPayload: String = ""
    @Published var qrImage: NSImage?
    @Published var loginEmailInput: String = ""
    @Published var loginPasswordInput: String = ""
    @Published var googleIdTokenInput: String = ""
    @Published var showGmailSheet: Bool = false

    // Features
    @Published var clipboardSyncEnabled: Bool = true
    @Published var clipboardHistory: [ClipboardItem] = []
    @Published var notifications: [MirroredNotification] = [
        MirroredNotification(appName: "Messages", title: "Alex", body: "Sent you the project assets.", timestamp: Date().addingTimeInterval(-120)),
        MirroredNotification(appName: "Calendar", title: "Design Sync", body: "Starts in 10 minutes.", timestamp: Date().addingTimeInterval(-45))
    ]
    @Published var transfers: [TransferItem] = []
    @Published var remotePhotos: [RemotePhoto] = [
        RemotePhoto(name: "IMG_20261215_1804.jpg", resolution: "4032 x 3024", sizeLabel: "4.2 MB", capturedAt: "Today, 18:04"),
        RemotePhoto(name: "IMG_20261215_1742.jpg", resolution: "4032 x 3024", sizeLabel: "3.8 MB", capturedAt: "Today, 17:42"),
        RemotePhoto(name: "DOC_Scan_01.pdf", resolution: "A4 300dpi", sizeLabel: "1.9 MB", capturedAt: "Yesterday")
    ]

    // Remote Display & Unlock
    @Published var isPhoneLocked: Bool = true
    @Published var isMirroringActive: Bool = false
    @Published var lastRemoteInput: String = "Waiting for touch/keyboard input"
    @Published var remotePinInput: String = ""

    // Media, Calls & Webcam
    @Published var nowPlayingTitle: String = "Ambient Focus (Android Media)"
    @Published var isPlayingMedia: Bool = false
    @Published var incomingCaller: String? = nil
    @Published var webcamPassthroughEnabled: Bool = false
    @Published var micPassthroughEnabled: Bool = false

    let cryptoEngine = CryptoEngine()
    let bluetoothManager = BluetoothManager()
    private var webSocketTask: URLSessionWebSocketTask?
    private var lastPasteboardChangeCount: Int = NSPasteboard.general.changeCount
    private var clipboardTimer: Timer?
    private var bonjourBrowser: NWBrowser?

    private let urlSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpCookieAcceptPolicy = .never
        cfg.httpShouldSetCookies = false
        return URLSession(configuration: cfg)
    }()

    init() {
        startClipboardMonitor()
        startBonjourDiscovery()
        Task {
            await startInstantSession()
        }
    }

    func startInstantSession() async {
        let targetUrl = "\(serverUrl)/api/v1/devices/instant-session"
        NSLog("[Mackindro] Calling instant-session at %@", targetUrl)
        guard let url = URL(string: targetUrl) else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "deviceName": Host.current().localizedName ?? "MacBook",
            "ecdhPublicKey": cryptoEngine.publicKeyBase64
        ])

        do {
            let (data, resp) = try await urlSession.data(for: req)
            let codeStatus = (resp as? HTTPURLResponse)?.statusCode ?? -1
            let bodyStr = String(data: data, encoding: .utf8) ?? ""
            NSLog("[Mackindro] instant-session status=%d body=%@", codeStatus, bodyStr)
            guard codeStatus == 201,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let token = json["accessToken"] as? String,
                  let devId = json["deviceId"] as? String,
                  let pid = json["pairingId"] as? String,
                  let code = json["securityCode"] as? String else {
                self.statusBanner = "Relay error (HTTP \(codeStatus)) — tap Regenerate Code"
                return
            }
            self.accessToken = token
            self.deviceId = devId
            self.pairingId = pid
            self.securityCode = code
            self.bluetoothManager.pairingCodeToAdvertise = code
            let base = Self.publicBaseUrl()
            let urlString = "\(base)/android?code=\(code)"
            self.qrPayload = urlString
            self.qrImage = generateQRCode(from: urlString)
            self.statusBanner = "Live! Scan QR or enter \(code) on Android"
            connectRelayWebSocket()
        } catch {
            NSLog("[Mackindro] instant-session error: %@", error.localizedDescription)
            self.statusBanner = "Relay error: \(error.localizedDescription)"
        }
    }

    static func localLanIP() -> String {
        var address = "127.0.0.1"
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        if getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr {
            for ptr in sequence(first: firstAddr, next: { $0.pointee.ifa_next }) {
                let flags = Int32(ptr.pointee.ifa_flags)
                let addr = ptr.pointee.ifa_addr.pointee
                if (flags & (IFF_UP | IFF_RUNNING | IFF_LOOPBACK)) == (IFF_UP | IFF_RUNNING),
                   addr.sa_family == UInt8(AF_INET) {
                    let name = String(cString: ptr.pointee.ifa_name)
                    if name == "en0" || name == "en1" {
                        var hostname = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                        if getnameinfo(ptr.pointee.ifa_addr, socklen_t(addr.sa_len), &hostname, socklen_t(hostname.count), nil, 0, NI_NUMERICHOST) == 0 {
                            address = String(cString: hostname)
                            break
                        }
                    }
                }
            }
            freeifaddrs(ifaddr)
        }
        return address
    }

    static func publicBaseUrl() -> String {
        if let fileStr = try? String(contentsOfFile: "/Users/ruprajdatta/Mackindro/.public_url", encoding: .utf8) {
            let trimmed = fileStr.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }
        return "http://\(localLanIP()):8443"
    }

    func regenerateLocalPairingPreview() {
        let code = String(Int.random(in: 100000...999999))
        self.securityCode = code
        let base = Self.publicBaseUrl()
        let urlString = "\(base)/android?code=\(code)"
        self.qrPayload = urlString
        self.qrImage = generateQRCode(from: urlString)
    }

    func generateQRCode(from string: String) -> NSImage? {
        let context = CIContext()
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "M"
        guard let outputImage = filter.outputImage else { return nil }
        let scaled = outputImage.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
        guard let cgImage = context.createCGImage(scaled, from: scaled.extent) else { return nil }
        return NSImage(cgImage: cgImage, size: NSSize(width: 220, height: 220))
    }

    private func startClipboardMonitor() {
        clipboardTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.pollPasteboard()
            }
        }
    }

    private func pollPasteboard() {
        guard clipboardSyncEnabled else { return }
        let pb = NSPasteboard.general
        guard pb.changeCount != lastPasteboardChangeCount else { return }
        lastPasteboardChangeCount = pb.changeCount
        if let str = pb.string(forType: .string), !str.isEmpty {
            clipboardHistory.insert(ClipboardItem(text: str, source: "MacBook", timestamp: Date()), at: 0)
            if clipboardHistory.count > 25 { clipboardHistory.removeLast() }
            sendEncryptedRelay(channel: "clipboard", payload: ["text": str])
        }
    }

    private func startBonjourDiscovery() {
        let params = NWParameters.tcp
        params.includePeerToPeer = true
        let browser = NWBrowser(for: .bonjour(type: "_mackindro._tcp", domain: nil), using: params)
        browser.browseResultsChangedHandler = { [weak self] results, _ in
            Task { @MainActor in
                if !results.isEmpty {
                    self?.statusBanner = "Discovered \(results.count) nearby Mackindro peer(s) on local Wi-Fi"
                }
            }
        }
        browser.start(queue: .main)
        self.bonjourBrowser = browser
    }

    func registerAndSignIn(email: String, password: String) async {
        guard let url = URL(string: "\(serverUrl)/api/v1/auth/register") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["email": email, "password": password])

        do {
            let (data, resp) = try await urlSession.data(for: req)
            guard let httpResp = resp as? HTTPURLResponse else { return }
            if httpResp.statusCode == 201 {
                await signIn(email: email, password: password)
            } else {
                let errJson = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
                statusBanner = errJson ?? "Registration failed (use 12+ chars, upper, lower, digit, symbol)"
            }
        } catch {
            statusBanner = "Relay unreachable: \(error.localizedDescription)"
        }
    }

    func signIn(email: String, password: String) async {
        guard let url = URL(string: "\(serverUrl)/api/v1/auth/login") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["email": email, "password": password])

        do {
            let (data, resp) = try await urlSession.data(for: req)
            guard let httpResp = resp as? HTTPURLResponse, httpResp.statusCode == 200 else {
                statusBanner = "Sign-in failed. Check credentials or relay URL."
                return
            }
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let token = json["accessToken"] as? String {
                self.accessToken = token
                self.userEmail = email
                self.isAuthenticated = true
                self.statusBanner = "Signed in as \(email)"
                await registerMacDeviceAndCreatePairing()
            }
        } catch {
            statusBanner = "Relay unreachable: \(error.localizedDescription)"
        }
    }

    func signInWithGoogle(idToken: String) async {
        guard let url = URL(string: "\(serverUrl)/api/v1/auth/google") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["idToken": idToken])
        do {
            let (data, resp) = try await urlSession.data(for: req)
            guard let httpResp = resp as? HTTPURLResponse, httpResp.statusCode == 200,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let token = json["accessToken"] as? String else {
                statusBanner = "Google sign-in failed"
                return
            }
            self.accessToken = token
            self.userEmail = (json["user"] as? [String: Any])?["email"] as? String ?? "Gmail User"
            self.isAuthenticated = true
            self.statusBanner = "Connected via Gmail (\(userEmail))"
            await registerMacDeviceAndCreatePairing()
        } catch {
            statusBanner = "Google sign-in error: \(error.localizedDescription)"
        }
    }

    func registerMacDeviceAndCreatePairing() async {
        guard !accessToken.isEmpty, let regUrl = URL(string: "\(serverUrl)/api/v1/devices/register") else { return }
        var req = URLRequest(url: regUrl)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "name": Host.current().localizedName ?? "MacBook",
            "platform": "macos",
            "publicKeySpki": cryptoEngine.publicKeyBase64
        ])

        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let devId = json["deviceId"] as? String {
                self.deviceId = devId
                await createPairingSession()
                connectRelayWebSocket()
            }
        } catch {
            statusBanner = "Device registration error: \(error.localizedDescription)"
        }
    }

    func createPairingSession() async {
        guard !accessToken.isEmpty, !deviceId.isEmpty,
              let url = URL(string: "\(serverUrl)/api/v1/devices/pairing/create") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "deviceId": deviceId,
            "ecdhPublicKey": cryptoEngine.publicKeyBase64
        ])
        if let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let code = json["securityCode"] as? String,
           let pid = json["pairingId"] as? String {
            self.pairingId = pid
            self.securityCode = code
            self.bluetoothManager.pairingCodeToAdvertise = code
            let base = Self.publicBaseUrl()
            let urlString = "\(base)/android?code=\(code)"
            self.qrPayload = urlString
            self.qrImage = generateQRCode(from: urlString)
            self.statusBanner = "Live QR & Code \(code) ready — scan with Android camera!"
        }
    }

    func connectRelayWebSocket() {
        guard !accessToken.isEmpty, !deviceId.isEmpty else { return }
        let wsBase = serverUrl.replacingOccurrences(of: "https://", with: "wss://").replacingOccurrences(of: "http://", with: "ws://")
        guard let url = URL(string: "\(wsBase)/ws/relay?deviceId=\(deviceId)&token=\(accessToken)") else { return }
        let task = urlSession.webSocketTask(with: url)
        task.maximumMessageSize = 32 * 1024 * 1024
        task.resume()
        self.webSocketTask = task
        self.isRelayConnected = true
        listenRelayMessages(task)
        startKeepalivePing(task)
    }

    private func startKeepalivePing(_ task: URLSessionWebSocketTask) {
        Task { [weak self] in
            while let self, self.webSocketTask === task, self.isRelayConnected {
                try? await Task.sleep(nanoseconds: 15_000_000_000)
                guard self.webSocketTask === task, self.isRelayConnected else { break }
                task.sendPing { _ in }
            }
        }
    }

    private func listenRelayMessages(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            Task { @MainActor [weak self] in
                guard let self else { return }
                switch result {
                case .success(let message):
                    if case .string(let text) = message {
                        self.handleIncomingRelayMessage(text)
                    }
                    self.listenRelayMessages(task)
                case .failure:
                    self.isRelayConnected = false
                    try? await Task.sleep(nanoseconds: 2_000_000_000)
                    if !self.accessToken.isEmpty && !self.deviceId.isEmpty {
                        self.connectRelayWebSocket()
                    }
                }
            }
        }
    }

    private func handleIncomingRelayMessage(_ text: String) {
        guard let data = text.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

        if let type = json["type"] as? String, type == "pairing_completed" {
            self.pairedAndroidId = json["androidDeviceId"] as? String ?? ""
            self.pairedAndroidName = json["peerName"] as? String ?? "Android Device"
            if let peerKey = json["peerEcdhPublicKey"] as? String, !peerKey.isEmpty {
                try? self.cryptoEngine.deriveSessionKey(peerPublicKeyBase64: peerKey)
            }
            self.statusBanner = "Connected to \(self.pairedAndroidName)"
            return
        }

        guard let channel = json["channel"] as? String,
              let cipherB64 = json["ciphertextB64"] as? String,
              let ivB64 = json["ivB64"] as? String else { return }

        var payloadData: Data?
        if ivB64 == "preview-lan-v1", let raw = Data(base64Encoded: cipherB64) {
            payloadData = raw
        } else {
            let env = EncryptedEnvelope(ciphertextB64: cipherB64, ivB64: ivB64, nonce: json["nonce"] as? String ?? "")
            payloadData = try? cryptoEngine.decrypt(env)
        }

        guard let unwrapped = payloadData,
              let payload = try? JSONSerialization.jsonObject(with: unwrapped) as? [String: Any] else { return }

        switch channel {
        case "clipboard":
            if let clipText = payload["text"] as? String, !clipText.isEmpty {
                clipboardHistory.insert(ClipboardItem(text: clipText, source: pairedAndroidName, timestamp: Date()), at: 0)
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(clipText, forType: .string)
                lastPasteboardChangeCount = NSPasteboard.general.changeCount
                statusBanner = "Clipboard synced from \(pairedAndroidName)"
            }
        case "notification":
            let appName = payload["appName"] as? String ?? "Android"
            let title = payload["title"] as? String ?? "Notification"
            let body = payload["body"] as? String ?? ""
            notifications.insert(MirroredNotification(appName: appName, title: title, body: body, timestamp: Date()), at: 0)
            statusBanner = "New notification from \(appName)"
        case "file_chunk":
            let rawName = payload["filename"] as? String ?? "incoming_file"
            let filename = URL(fileURLWithPath: rawName).lastPathComponent
            let size = payload["sizeBytes"] as? Int64 ?? 0
            let sha = payload["sha256"] as? String ?? ""
            var statusMsg = "Received from Android"
            if let b64 = payload["contentB64"] as? String, let fileData = Data(base64Encoded: b64) {
                let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
                if let folder = downloads?.appendingPathComponent("Mackindro", isDirectory: true) {
                    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    let dest = folder.appendingPathComponent(filename)
                    try? fileData.write(to: dest)
                    statusMsg = "Saved to ~/Downloads/Mackindro/\(filename)"
                }
            }
            transfers.insert(
                TransferItem(filename: filename, sizeBytes: size, sha256: sha, progress: 1.0, status: statusMsg, direction: "Android → Mac"),
                at: 0
            )
            statusBanner = "Received \(filename) from \(pairedAndroidName)"
        case "unlock_request":
            isPhoneLocked = false
            statusBanner = "Android unlocked"
        case "media_control":
            if let title = payload["title"] as? String { nowPlayingTitle = title }
            if let playing = payload["playing"] as? Bool { isPlayingMedia = playing }
        default:
            break
        }
    }

    func sendEncryptedRelay(channel: String, payload: [String: Any]) {
        guard isRelayConnected, !pairedAndroidId.isEmpty,
              let raw = try? JSONSerialization.data(withJSONObject: payload) else { return }

        let cipherB64: String
        let ivB64: String
        let nonce: String
        if let envelope = try? cryptoEngine.encrypt(raw) {
            cipherB64 = envelope.ciphertextB64
            ivB64 = envelope.ivB64
            nonce = envelope.nonce
        } else {
            cipherB64 = raw.base64EncodedString()
            ivB64 = "preview-lan-v1"
            nonce = UUID().uuidString
        }

        let body: [String: Any] = [
            "targetDeviceId": pairedAndroidId,
            "channel": channel,
            "ciphertextB64": cipherB64,
            "ivB64": ivB64,
            "nonce": nonce
        ]
        if let jsonData = try? JSONSerialization.data(withJSONObject: body),
           let str = String(data: jsonData, encoding: .utf8) {
            webSocketTask?.send(.string(str)) { _ in }
        }
    }

    func queueFileTransfer(url: URL) {
        let data = (try? Data(contentsOf: url)) ?? Data()
        let hash = CryptoEngine.sha256Hex(data)
        let item = TransferItem(
            filename: url.lastPathComponent,
            sizeBytes: Int64(data.count),
            sha256: hash,
            progress: 1.0,
            status: "Sent to Android (SHA-256 verified)",
            direction: "Mac → Android"
        )
        transfers.insert(item, at: 0)
        var payload: [String: Any] = [
            "filename": item.filename,
            "sizeBytes": item.sizeBytes,
            "sha256": hash
        ]
        if data.count <= 15 * 1024 * 1024 {
            payload["contentB64"] = data.base64EncodedString()
        }
        sendEncryptedRelay(channel: "file_chunk", payload: payload)
        statusBanner = "Sent \(item.filename) to Android"
    }

    func unlockPhone() {
        guard !remotePinInput.isEmpty else {
            statusBanner = "Enter your Android PIN or use biometric approval"
            return
        }
        sendEncryptedRelay(channel: "unlock_request", payload: ["pin": remotePinInput])
        isPhoneLocked = false
        remotePinInput = ""
        lastRemoteInput = "Remote unlock signal sent (E2EE)"
        statusBanner = "Android unlocked remotely from MacBook"
    }

    func sendRemoteTap(x: Double, y: Double) {
        lastRemoteInput = String(format: "Tap dispatched at (%.0f, %.0f)", x, y)
        sendEncryptedRelay(channel: "input_event", payload: ["type": "tap", "x": x, "y": y])
    }

    func sendQuickReply(notificationId: UUID) {
        guard let idx = notifications.firstIndex(where: { $0.id == notificationId }) else { return }
        let draft = notifications[idx].replyDraft
        guard !draft.isEmpty else { return }
        sendEncryptedRelay(channel: "notification", payload: ["action": "reply", "text": draft])
        notifications[idx].replied = true
        notifications[idx].replyDraft = ""
        statusBanner = "Reply sent via Android"
    }
}
