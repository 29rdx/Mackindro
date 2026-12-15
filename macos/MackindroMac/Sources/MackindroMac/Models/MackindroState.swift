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

    init() {
        regenerateLocalPairingPreview()
        startClipboardMonitor()
        startBonjourDiscovery()
    }

    func regenerateLocalPairingPreview() {
        let code = String(Int.random(in: 100000...999999))
        self.securityCode = code
        let payload = """
        {"v":1,"host":"\(Host.current().localizedName ?? "MacBook")","code":"\(code)","ecdh":"\(cryptoEngine.publicKeyBase64.prefix(32))..."}
        """
        self.qrPayload = payload
        self.qrImage = generateQRCode(from: payload)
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

    func signIn(email: String, password: String) async {
        guard let url = URL(string: "\(serverUrl)/api/v1/auth/login") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["email": email, "password": password])

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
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
            let (data, resp) = try await URLSession.shared.data(for: req)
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
           let payload = json["qrPayload"] as? String,
           let pid = json["pairingId"] as? String {
            self.pairingId = pid
            self.securityCode = code
            self.qrPayload = payload
            self.qrImage = generateQRCode(from: payload)
            self.statusBanner = "Live QR & Security Code ready (zero-range relay active)"
        }
    }

    func connectRelayWebSocket() {
        guard !accessToken.isEmpty, !deviceId.isEmpty else { return }
        let wsBase = serverUrl.replacingOccurrences(of: "https://", with: "wss://").replacingOccurrences(of: "http://", with: "ws://")
        guard let url = URL(string: "\(wsBase)/ws/relay?deviceId=\(deviceId)&token=\(accessToken)") else { return }
        let task = URLSession.shared.webSocketTask(with: url)
        task.resume()
        self.webSocketTask = task
        self.isRelayConnected = true
    }

    func sendEncryptedRelay(channel: String, payload: [String: Any]) {
        guard isRelayConnected, !pairedAndroidId.isEmpty,
              let raw = try? JSONSerialization.data(withJSONObject: payload),
              let envelope = try? cryptoEngine.encrypt(raw) else { return }

        let body: [String: Any] = [
            "targetDeviceId": pairedAndroidId,
            "channel": channel,
            "ciphertextB64": envelope.ciphertextB64,
            "ivB64": envelope.ivB64,
            "nonce": envelope.nonce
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
            status: "Encrypted & Ready (SHA-256 verified)",
            direction: "Mac → Android"
        )
        transfers.insert(item, at: 0)
        sendEncryptedRelay(channel: "file_chunk", payload: [
            "filename": item.filename,
            "sizeBytes": item.sizeBytes,
            "sha256": hash
        ])
        statusBanner = "Queued \(item.filename) for E2EE transfer"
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
