import Foundation
import CoreBluetooth

struct DiscoveredBluetoothDevice: Identifiable, Sendable {
    let id: UUID
    let name: String
    let rssi: Int
}

@MainActor
final class BluetoothManager: NSObject, ObservableObject {
    static let serviceUUID = CBUUID(string: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
    static let pairingCharUUID = CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E")

    @Published var isScanning = false
    @Published var bluetoothStateText = "Initializing"
    @Published var nearbyDevices: [DiscoveredBluetoothDevice] = []
    var pairingCodeToAdvertise: String = "000000"

    private var centralManager: CBCentralManager?
    private var peripheralManager: CBPeripheralManager?

    override init() {
        super.init()
        self.centralManager = CBCentralManager(delegate: self, queue: .main)
        self.peripheralManager = CBPeripheralManager(delegate: self, queue: .main)
    }

    func startDiscovery() {
        guard centralManager?.state == .poweredOn else {
            isScanning = false
            return
        }
        isScanning = true
        nearbyDevices.removeAll()
        centralManager?.scanForPeripherals(withServices: [Self.serviceUUID], options: [
            CBCentralManagerScanOptionAllowDuplicatesKey: false
        ])
    }

    func stopDiscovery() {
        isScanning = false
        centralManager?.stopScan()
    }

    func startAdvertising(deviceName: String) {
        guard peripheralManager?.state == .poweredOn else { return }
        let service = CBMutableService(type: Self.serviceUUID, primary: true)
        let char = CBMutableCharacteristic(
            type: Self.pairingCharUUID,
            properties: [.read, .write, .notify],
            value: nil,
            permissions: [.readable, .writeable]
        )
        service.characteristics = [char]
        peripheralManager?.removeAllServices()
        peripheralManager?.add(service)
        peripheralManager?.startAdvertising([
            CBAdvertisementDataServiceUUIDsKey: [Self.serviceUUID],
            CBAdvertisementDataLocalNameKey: deviceName
        ])
    }
}

extension BluetoothManager: CBCentralManagerDelegate {
    nonisolated func centralManagerDidUpdateState(_ central: CBCentralManager) {
        let state = central.state
        Task { @MainActor in
            switch state {
            case .poweredOn: bluetoothStateText = "Bluetooth Ready"
            case .poweredOff: bluetoothStateText = "Bluetooth Off"
            case .unauthorized: bluetoothStateText = "Bluetooth Permission Needed"
            case .unsupported: bluetoothStateText = "Bluetooth Unavailable"
            default: bluetoothStateText = "Bluetooth Standby"
            }
        }
    }

    nonisolated func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? "Android Device"
        let id = peripheral.identifier
        let rssiVal = RSSI.intValue
        Task { @MainActor in
            if !nearbyDevices.contains(where: { $0.id == id }) {
                nearbyDevices.append(DiscoveredBluetoothDevice(id: id, name: name, rssi: rssiVal))
            }
        }
    }
}

extension BluetoothManager: CBPeripheralManagerDelegate {
    nonisolated func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if peripheral.state == .poweredOn {
            Task { @MainActor in
                startAdvertising(deviceName: Host.current().localizedName ?? "Mackindro-Mac")
            }
        }
    }

    nonisolated func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveRead request: CBATTRequest) {
        nonisolated(unsafe) let req = request
        nonisolated(unsafe) let periph = peripheral
        if req.characteristic.uuid.uuidString.caseInsensitiveCompare("6E400002-B5A3-F393-E0A9-E50E24DCCA9E") == .orderedSame {
            Task { @MainActor in
                req.value = Data(self.pairingCodeToAdvertise.utf8)
                periph.respond(to: req, withResult: .success)
            }
        } else {
            periph.respond(to: req, withResult: .attributeNotFound)
        }
    }
}
