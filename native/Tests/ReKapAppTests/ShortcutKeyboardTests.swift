import Testing

@testable import ReKapApp

@Test func defaultRecordingKeys() throws {
  let shortcut = try #require(Accelerator("Command+Shift+5"))
  #expect(shortcut.displayName == "⇧⌘5")
  #expect(["⌃", "⌥", "⇧", "⌘", "4", "5", "6"].filter(shortcut.highlights) == ["⇧", "⌘", "5"])
}

@Test func customRecordingKeys() throws {
  let shortcut = try #require(Accelerator("Ctrl+Alt+Space"))
  #expect(shortcut.displayName == "⌃⌥Space")
  #expect(["⌃", "⌥", "⇧", "⌘", "Space"].filter(shortcut.highlights) == ["⌃", "⌥", "Space"])
  #expect(Accelerator("Cmd+Enter")?.highlights("Return") == true)
  #expect(Accelerator("Command++")?.highlights("=") == true)
  #expect(Accelerator("Command+F16")?.highlights("F16") == true)
  #expect(Accelerator("Command+Unknown")?.highlights("fn") == false)
}
