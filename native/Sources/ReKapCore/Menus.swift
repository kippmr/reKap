// The menus as data: the app turns a template into an `NSMenu` and reports the `action` of the
// item that was picked. Items with a `role` are the system's own.
import Foundation

/// `m:ss`, `hh:mm:ss` from one hour
func formatTime(_ seconds: Double) -> String {
  let total = seconds.isFinite && seconds > 0 ? Int(seconds) : 0
  let pad = { (value: Int) in String(format: "%02d", value) }
  let prefix = total >= 3600 ? "\(pad(total / 3600)):\(pad(total % 3600 / 60))" : String(total % 3600 / 60)
  return "\(prefix):\(pad(total % 60))"
}

extension Core {
  private static let separator: JSON = ["type": "separator"]

  private var aboutItem: JSON { ["id": "about", "label": .string("About \(environment.appName)"), "action": "about"] }
  private var preferencesItem: JSON { ["id": "preferences", "label": "Preferences…", "accelerator": "Command+,", "action": "preferences"] }
  private var openFileItem: JSON { ["id": "openVideo", "label": "Open Video…", "accelerator": "Command+O", "action": "openVideo"] }
  private var videoHistoryItem: JSON { ["id": "videoHistory", "label": "Video History", "accelerator": "Command+Y", "action": "videoHistory"] }
  private var exportHistoryItem: JSON {
    ["id": "exportHistory", "label": "Export History", "enabled": .bool(!recordOrder.isEmpty), "action": "exportHistory"]
  }
  private var sendFeedbackItem: JSON { ["id": "sendFeedback", "label": "Send Feedback…", "action": "sendFeedback"] }
  private var quitItem: JSON { ["role": "quit", "label": .string("Quit \(environment.appName)"), "accelerator": "Command+Q"] }

  /// `devices`: the audio inputs, `defaultDevice`: the system's, `hasMicrophoneAccess`
  private func microphoneItem(_ args: JSON) -> JSON {
    let devices = asList(args["devices"]).filter { $0.object != nil }
    let isRecordAudioEnabled = getBooleanSetting("recordAudio")
    var selected = asString(settings["audioInputDeviceId"], Core.defaultInputDeviceId)

    // An empty list means the devices could not be listed (no permission, helper error): that says
    // nothing about the selected one
    if selected != Core.defaultInputDeviceId, !devices.isEmpty, devices.allSatisfy({ $0["id"]?.string != selected }) {
      _ = try? setSetting("audioInputDeviceId", .string(Core.defaultInputDeviceId))
      selected = Core.defaultInputDeviceId
    }

    let defaultName = args["defaultDevice"]?.object.map { " (\(asString($0["name"])))" } ?? ""
    let choices: [JSON] = [["name": .string("System Default\(defaultName)"), "id": .string(Core.defaultInputDeviceId)]] + devices

    return [
      "id": "audioDevices",
      "label": "Microphone",
      "visible": .bool(args["hasMicrophoneAccess"] == true),
      "submenu": .array(
        [["label": "None", "type": "checkbox", "checked": .bool(!isRecordAudioEnabled), "action": "microphone.none"]]
          + choices.map { device -> JSON in
            [
              "label": .string(asString(device["name"])),
              "type": "checkbox",
              "checked": .bool(isRecordAudioEnabled && device["id"]?.string == selected),
              "action": "microphone.select",
              "value": .string(asString(device["id"])),
            ]
          }),
    ]
  }

  /// The menu of the menu bar item, and of the cog in the cropper's action bar
  func cogMenu(_ args: JSON) -> [JSON] {
    [
      aboutItem, Core.separator, preferencesItem, Core.separator, microphoneItem(args), Core.separator, openFileItem, videoHistoryItem,
      exportHistoryItem, Core.separator, sendFeedbackItem, Core.separator, quitItem,
    ]
  }

  /// The menu of the menu bar item while recording. `duration` is the recorded time in milliseconds.
  func recordMenu(duration: Double, isPaused: Bool) -> [JSON] {
    [
      ["id": "duration", "label": .string(formatTime(duration / 1000)), "enabled": false],
      Core.separator,
      isPaused
        ? ["id": "resumeRecording", "label": "Resume", "action": "recording.resume"]
        : ["id": "pauseRecording", "label": "Pause", "action": "recording.pause"],
      ["id": "stopRecording", "label": "Stop", "action": "recording.stop"],
      Core.separator,
      quitItem,
    ]
  }

  /// The menu bar while one of reKap's windows is in front. An editor of a new recording also gets “Save Original…”.
  func applicationMenu(hasSaveOriginal: Bool) -> [JSON] {
    let separator = Core.separator
    let saveOriginal: [JSON] =
      hasSaveOriginal
      ? [separator, ["id": "saveOriginal", "label": "Save Original…", "accelerator": "Command+S", "action": "saveOriginal"]] : []

    return [
      [
        "id": "app",
        "label": .string(environment.appName),
        "submenu": [
          aboutItem, separator, preferencesItem, separator,
          ["role": "services", "label": "Services"],
          separator,
          ["role": "hide", "label": .string("Hide \(environment.appName)"), "accelerator": "Command+H"],
          ["role": "hideOthers", "label": "Hide Others", "accelerator": "Command+Alt+H"],
          ["role": "unhide", "label": "Show All"],
          separator, quitItem,
        ],
      ],
      [
        "id": "file",
        "label": "File",
        "submenu": .array([openFileItem] + saveOriginal + [separator, ["role": "close", "label": "Close Window", "accelerator": "Command+W"]]),
      ],
      [
        "id": "edit",
        "label": "Edit",
        "submenu": [
          ["role": "undo", "label": "Undo", "accelerator": "Command+Z"],
          ["role": "redo", "label": "Redo", "accelerator": "Command+Shift+Z"],
          separator,
          ["role": "cut", "label": "Cut", "accelerator": "Command+X"],
          ["role": "copy", "label": "Copy", "accelerator": "Command+C"],
          ["role": "paste", "label": "Paste", "accelerator": "Command+V"],
          ["role": "delete", "label": "Delete"],
          ["role": "selectAll", "label": "Select All", "accelerator": "Command+A"],
        ],
      ],
      [
        "id": "window",
        "label": "Window",
        "role": "windowMenu",
        "submenu": [
          ["role": "minimize", "label": "Minimize", "accelerator": "Command+M"],
          ["role": "zoom", "label": "Zoom"],
          separator, videoHistoryItem, exportHistoryItem, separator,
          ["role": "front", "label": "Bring All to Front"],
        ],
      ],
      ["id": "help", "label": "Help", "role": "help", "submenu": [sendFeedbackItem]],
    ]
  }
}
