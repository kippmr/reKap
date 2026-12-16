import AppKit
import Testing

@testable import ReKapApp

@Test func recordingGuideFollowsListSizeAndPosition() {
  let display = CGRect(x: -1920, y: -200, width: 1920, height: 1080)
  let settings = CGRect(x: -1520, y: -100, width: 740, height: 800)
  for height: CGFloat in [48, 270, 454] {
    let list = CGRect(x: -1268, y: 20, width: 468, height: height)
    let guide = ScreenRecordingLayout.guideFrame(settings: settings, list: list, display: display)
    #expect(guide == CGRect(x: list.minX, y: list.maxY + 8, width: list.width, height: 100))
  }
}

@Test func recordingGuideWithoutAccessibility() {
  let display = CGRect(x: 0, y: 0, width: 1920, height: 1200)
  let settings = CGRect(x: 400, y: 50, width: 740, height: 1084)
  let guide = ScreenRecordingLayout.guideFrame(settings: settings, list: nil, display: display)
  #expect(guide == CGRect(x: 652, y: 632, width: 468, height: 100))
  let lower = settings.offsetBy(dx: 0, dy: 600)
  #expect(ScreenRecordingLayout.guideFrame(settings: lower, list: nil, display: display) == nil)
}

@Test func recordingGuideSkipsSharingIndicatorOnSecondDisplay() {
  let badge = CGRect(x: 268, y: 1767, width: 66, height: 20)
  let settings = CGRect(x: 252, y: 1751, width: 740, height: 1084)
  let display = CGRect(x: 0, y: 1470, width: 3840, height: 1570)
  #expect(ScreenRecordingLayout.settingsFrame(in: [badge]) == nil)
  #expect(ScreenRecordingLayout.settingsFrame(in: [badge, settings]) == settings)
  let guide = ScreenRecordingLayout.guideFrame(settings: settings, list: nil, display: display)
  #expect(guide == CGRect(x: 504, y: 2333, width: 468, height: 100))
}

@MainActor @Test func recordingGuideCannotTakeKeyboardFocus() {
  _ = NSApplication.shared
  let guide = ScreenRecordingGuide()
  #expect(!guide.canBecomeKey)
  #expect(!guide.canBecomeMain)
  #expect(guide.styleMask.contains(.nonactivatingPanel))
}
