import Foundation
import CryptoKit

struct EncryptedEnvelope: Codable, Sendable {
    let ciphertextB64: String
    let ivB64: String
    let nonce: String
}

final class CryptoEngine: @unchecked Sendable {
    private var privateKey: P256.KeyAgreement.PrivateKey
    private var sessionKey: SymmetricKey?

    init() {
        self.privateKey = P256.KeyAgreement.PrivateKey()
    }

    var publicKeyBase64: String {
        privateKey.publicKey.x963Representation.base64EncodedString()
    }

    func deriveSessionKey(peerPublicKeyBase64: String, saltData: Data = Data("mackindro-e2ee-v1".utf8)) throws {
        guard let raw = Data(base64Encoded: peerPublicKeyBase64) else {
            throw CryptoKitError.incorrectParameterSize
        }
        let peerKey = try P256.KeyAgreement.PublicKey(x963Representation: raw)
        let sharedSecret = try privateKey.sharedSecretFromKeyAgreement(with: peerKey)
        self.sessionKey = sharedSecret.hkdfDerivedSymmetricKey(
            using: SHA256.self,
            salt: saltData,
            sharedInfo: Data("mackindro-session".utf8),
            outputByteCount: 32
        )
    }

    func encrypt(_ plaintext: Data) throws -> EncryptedEnvelope {
        guard let key = sessionKey else {
            throw CryptoKitError.authenticationFailure
        }
        let nonce = AES.GCM.Nonce()
        let sealed = try AES.GCM.seal(plaintext, using: key, nonce: nonce)
        let combined = sealed.ciphertext + sealed.tag
        return EncryptedEnvelope(
            ciphertextB64: combined.base64EncodedString(),
            ivB64: Data(nonce).base64EncodedString(),
            nonce: UUID().uuidString
        )
    }

    func decrypt(_ envelope: EncryptedEnvelope) throws -> Data {
        guard let key = sessionKey,
              let combined = Data(base64Encoded: envelope.ciphertextB64),
              let ivData = Data(base64Encoded: envelope.ivB64),
              combined.count >= 16 else {
            throw CryptoKitError.authenticationFailure
        }
        let nonce = try AES.GCM.Nonce(data: ivData)
        let ciphertext = combined.dropLast(16)
        let tag = combined.suffix(16)
        let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
        return try AES.GCM.open(box, using: key)
    }

    static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
