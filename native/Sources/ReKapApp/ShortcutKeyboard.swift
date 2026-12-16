import SwiftUI

extension Accelerator {
  private static let modifierSymbols: [(NSEvent.ModifierFlags, String)] = [
    (.control, "⌃"), (.option, "⌥"), (.shift, "⇧"), (.command, "⌘"),
  ]

  var displayName: String {
    let prefix = Self.modifierSymbols.filter { modifiers.contains($0.0) }.map(\.1).joined()
    return prefix + (key.count == 1 ? key.uppercased() : key.capitalized)
  }

  func highlights(_ label: String) -> Bool {
    if let modifier = Self.modifierSymbols.first(where: { $0.1 == label }) {
      return modifiers.contains(modifier.0)
    }
    return keyCode != nil && Accelerator(label)?.keyCode == keyCode
  }
}

struct ShortcutKeyboard: View {
  let shortcut: Accelerator?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ViewState private var pulse = false
  @ViewState private var revealed = false

  private var rows: [[String]] {
    var rows = [
      ["Esc"] + (1...12).map { "F\($0)" } + ["Delete"],
      ["`", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", "Backspace"],
      ["Tab", "Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "[", "]", "\\"],
      ["Caps", "A", "S", "D", "F", "G", "H", "J", "K", "L", ";", "'", "Return"],
      ["⇧", "Z", "X", "C", "V", "B", "N", "M", ",", ".", "/", "RightShift", "Up"],
      ["fn", "⌃", "⌥", "⌘", "Space", "RightCommand", "RightOption", "Left", "Down", "Right"],
    ]
    if let shortcut, !rows.joined().contains(where: { Accelerator($0)?.keyCode == shortcut.keyCode }) {
      rows[0][13] = shortcut.key.capitalized
    }
    return rows
  }

  var body: some View {
    let rows = self.rows
    VStack(spacing: 0) {
      VStack(spacing: 3) {
        ForEach(rows.indices, id: \.self) { index in
          let keys = rows[index]
          HStack(spacing: 3) {
            ForEach(keys, id: \.self) { key in
              cap(key, active: shortcut?.highlights(key) == true)
                .frame(width: width(key), height: index == 0 ? 21 : 26)
            }
          }
        }
      }
      .padding(7)
      .background(Color(white: 0.73), in: RoundedRectangle(cornerRadius: 13))
      .drawingGroup()
      .shadow(color: .black.opacity(0.25), radius: 12, y: 6)
      .accessibilityHidden(true)
      .offset(y: revealed || reduceMotion ? 0 : 280)
      .animation(reduceMotion ? nil : .spring(duration: 0.9, bounce: 0.04).delay(0.2), value: revealed)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(
        LinearGradient(
          colors: [
            Color(red: 0.04, green: 0.06, blue: 0.19), Color.indigo, Color(red: 1, green: 0.69, blue: 0.52),
          ], startPoint: .top, endPoint: .bottomTrailing)
      )
      .clipped()
      .onAppear { revealed = true }
      .task(id: reduceMotion) {
        guard !reduceMotion else {
          pulse = false
          return
        }
        try? await Task.sleep(for: .milliseconds(1150))
        if !Task.isCancelled { pulse = true }
      }

      VStack(spacing: 8) {
        if let shortcut {
          Text("Press \(Text(shortcut.displayName).foregroundStyle(.blue)) to open \(App.name)")
            .font(.title2.weight(.semibold))
          Text("You can change this shortcut in Settings.")
        } else {
          Text("You’re ready to record").font(.title2.weight(.semibold))
          Text("Set an available shortcut in Settings or use the menu bar.")
        }
      }
      .padding(.top, 26)
      .offset(y: revealed || reduceMotion ? 0 : 35)
      .opacity(revealed ? 1 : 0)
      .animation(.easeOut(duration: 0.42).delay(reduceMotion ? 0 : 0.3), value: revealed)
    }
  }

  private func width(_ key: String) -> CGFloat {
    switch key {
    case "Backspace", "Delete": 54
    case "Tab", "\\": 39.5
    case "Caps", "Return": 54
    case "⇧", "RightShift": 55
    case "Space": 157
    case "⌘", "RightCommand": 33.5
    default: 26
    }
  }

  private func cap(_ key: String, active: Bool) -> some View {
    let labels = [
      "RightShift": "⇧", "RightCommand": "⌘", "RightOption": "⌥", "Up": "↑", "Left": "←", "Down": "↓", "Right": "→", "Backspace": "⌫",
      "Return": "↩", "Delete": "⌦", "Tab": "⇥",
    ]
    let label = labels[key] ?? key
    let shape = RoundedRectangle(cornerRadius: 4)
    return Text(label)
      .font(.system(size: label.count > 1 ? 9 : 13, weight: .medium))
      .minimumScaleFactor(0.6).lineLimit(1)
      .foregroundStyle(active ? Color.white : Color.black.opacity(0.75))
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(active ? Color(red: 0.02, green: 0.38, blue: 0.86) : Color(white: 0.98), in: shape)
      .shadow(color: active ? .blue : .black.opacity(0.3), radius: active ? 4 : 0, y: 1)
      .scaleEffect(active && pulse && !reduceMotion ? 0.95 : 1)
      .animation(active && !reduceMotion ? .easeInOut(duration: 0.72).repeatForever() : nil, value: pulse)
  }
}
