import AVFoundation

/// Audio input devices. `id` is AVCaptureDevice.uniqueID (the CoreAudio device UID), which is
/// exactly what SCStreamConfiguration.microphoneCaptureDeviceID expects.
enum AudioDevices {
    static func transportName(_ type: Int32) -> String {
        switch fourCharCode(UInt32(bitPattern: type)) {
        case "bltn": "builtin"
        case "usb ": "usb"
        case "blue", "blea": "bluetooth"
        case "virt": "virtual"
        case "grup", "aggr": "aggregate"
        case "hdmi": "hdmi"
        case "dprt": "displayport"
        case "airp": "airplay"
        case "thun": "thunderbolt"
        case "1394": "firewire"
        case "pci ": "pci"
        case "eavb": "avb"
        case "ccwd", "cont": "continuity"
        default: "unknown"
        }
    }

    static func run(_ argv: [String]) throws {
        let session = AVCaptureDevice.DiscoverySession(
            deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified)
        let defaultID = AVCaptureDevice.default(for: .audio)?.uniqueID
        let devices: [[String: Any]] = session.devices.map { device in
            [
                "id": device.uniqueID,
                "name": device.localizedName,
                "isDefault": device.uniqueID == defaultID,
                "transportType": transportName(device.transportType),
                "manufacturer": device.manufacturer,
            ]
        }
        Output.emit(["devices": devices])
    }
}
