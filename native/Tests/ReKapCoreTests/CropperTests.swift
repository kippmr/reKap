// The cropper's selection: what the pointer, the size fields and the ratio menu do to it.
import Testing

@testable import ReKapCore

private typealias Rect = CropperModel.Rect
private typealias Handle = CropperModel.Handle

private func model(_ saved: Rect? = Rect(x: 100, y: 100, width: 400, height: 300)) -> CropperModel {
  CropperModel(screenWidth: 1000, screenHeight: 800, saved: saved, ratio: [4, 3])
}

@Test func findsTheNearestRatio() {
  #expect(CropperModel.nearestRatio(649, 360) == [9, 5])
  #expect(CropperModel.nearestRatio(1920, 1080) == [16, 9])
  #expect(CropperModel.nearestRatio(300, 300) == [1, 1])
  #expect(CropperModel.nearestRatio(300, 400) == [3, 4])
}

@Test func startsWithoutASelectionInTheCentre() {
  let cropper = model(nil)
  #expect(cropper.selection == Rect(x: 500, y: 400, width: 0, height: 0))
  #expect(!cropper.hasSelection)
}

@Test func dragsOutANewSelection() {
  var cropper = model(nil)
  cropper.startPicking(x: 300, y: 300)
  #expect(cropper.isPicking)
  cropper.drag(x: 300, y: 300)
  #expect(cropper.isPicking)

  cropper.drag(x: 500, y: 400)
  #expect(cropper.isResizing)
  #expect(cropper.handle == Handle(bottom: true, right: true))
  #expect(cropper.selection == Rect(x: 300, y: 300, width: 200, height: 100))

  // Past where it started, the selection flips
  cropper.drag(x: 250, y: 260)
  #expect(cropper.selection == Rect(x: 250, y: 260, width: 50, height: 40))
  #expect(cropper.handle == Handle(top: true, left: true))

  // The pointer leaves the display, the selection does not
  cropper.drag(x: -80, y: 900)
  #expect(cropper.selection == Rect(x: 0, y: 300, width: 300, height: 500))
  do { let end = cropper.endDrag(); #expect(end == .changed) }
  #expect(cropper.ratio == [3, 5])
  #expect(!cropper.isDragging)
}

@Test func aClickOutsideClosesTheCropper() {
  var cropper = model()
  cropper.startPicking(x: 30, y: 30)
  do { let end = cropper.endDrag(); #expect(end == .close) }
  do { let end = cropper.endDrag(); #expect(end == .nothing) }
  #expect(cropper.selection == Rect(x: 100, y: 100, width: 400, height: 300))
}

@Test func aSelectionIsNeverTiny() {
  var cropper = model(nil)
  cropper.startPicking(x: 990, y: 790)
  cropper.drag(x: 995, y: 793)
  do { let end = cropper.endDrag(); #expect(end == .changed) }
  // 20 x 20 at the least, moved to stay on the display
  #expect(cropper.selection == Rect(x: 980, y: 780, width: 20, height: 20))
}

@Test func resizesFromAHandle() {
  var cropper = model()
  cropper.startResizing(Handle(right: true))
  cropper.drag(x: 700, y: 50)
  #expect(cropper.selection == Rect(x: 100, y: 100, width: 600, height: 300))
  #expect(cropper.ratio == [2, 1])
  _ = cropper.endDrag()

  cropper.startResizing(Handle(top: true, left: true))
  cropper.drag(x: 50, y: 60)
  #expect(cropper.selection == Rect(x: 50, y: 60, width: 650, height: 340))
  _ = cropper.endDrag()
}

@Test func resizesFromTheCentreWithOption() {
  var cropper = model()
  cropper.resizesFromCenter = true
  cropper.startResizing(Handle(bottom: true, right: true))
  cropper.drag(x: 550, y: 420)
  // 50 more to the right and 20 more down, and as much on the other sides
  #expect(cropper.selection == Rect(x: 50, y: 80, width: 500, height: 340))
}

@Test func keepsALockedRatio() {
  var cropper = model()
  cropper.isRatioLocked = true
  cropper.startResizing(Handle(bottom: true, right: true))
  cropper.drag(x: 700, y: 420)
  // The width changed most: the height follows it
  #expect(cropper.selection == Rect(x: 100, y: 100, width: 600, height: 450))
  #expect(cropper.ratio == [4, 3])

  // Not past the bottom of the display: the width gives way
  cropper.drag(x: 1000, y: 800)
  #expect(cropper.selection == Rect(x: 100, y: 100, width: 900, height: 675))
  cropper.drag(x: 1000, y: 100)
  _ = cropper.endDrag()

  cropper = model(Rect(x: 100, y: 300, width: 400, height: 300))
  cropper.isRatioLocked = true
  cropper.startResizing(Handle(top: true, right: true))
  cropper.drag(x: 1000, y: 300)
  // 900 wide would be 675 high, which starts above the display: 600 high from the top, 800 wide
  #expect(cropper.selection == Rect(x: 100, y: 0, width: 800, height: 600))
}

@Test func movesWithinTheDisplay() {
  var cropper = model()
  cropper.startMoving(x: 200, y: 200)
  #expect(!cropper.showsHandles)
  cropper.drag(x: 260, y: 230)
  #expect(cropper.selection == Rect(x: 160, y: 130, width: 400, height: 300))

  // Each direction stops at its own edge
  cropper.drag(x: 2000, y: 240)
  #expect(cropper.selection == Rect(x: 160, y: 140, width: 400, height: 300))
  cropper.drag(x: 2000, y: -500)
  #expect(cropper.selection == Rect(x: 160, y: 140, width: 400, height: 300))
  do { let end = cropper.endDrag(); #expect(end == .changed) }
  #expect(cropper.showsHandles)
}

@Test func picksARatio() {
  var cropper = model()
  cropper.setRatio([16, 9])
  #expect(cropper.selection == Rect(x: 100, y: 100, width: 400, height: 225))
  #expect(cropper.isRatioLocked)

  // Too high for the display: the width follows the height
  cropper = model(Rect(x: 100, y: 100, width: 900, height: 300))
  cropper.setRatio([1, 1])
  #expect(cropper.selection == Rect(x: 100, y: 0, width: 800, height: 800))

  cropper = model()
  cropper.swapDimensions()
  #expect(cropper.selection == Rect(x: 100, y: 100, width: 300, height: 400))
  #expect(cropper.ratio == [3, 4])
}

@Test func takesTypedSizes() {
  var cropper = model()
  do { let taken = cropper.setWidth("640"); #expect(taken) }
  #expect(cropper.selection == Rect(x: 100, y: 100, width: 640, height: 300))
  #expect(cropper.ratio == [15, 7])

  // Not a number, too small, too large
  do { let taken = cropper.setWidth("12a"); #expect(!taken) }
  do { let taken = cropper.setWidth(""); #expect(!taken) }
  #expect(cropper.selection.width == 640)
  do { let taken = cropper.setHeight("5"); #expect(!taken) }
  #expect(cropper.selection.height == 20)
  do { let taken = cropper.setWidth("5000"); #expect(!taken) }
  #expect(cropper.selection == Rect(x: 0, y: 100, width: 1000, height: 20))

  cropper = model()
  cropper.isRatioLocked = true
  do { let taken = cropper.setHeight("600"); #expect(taken) }
  #expect(cropper.selection == Rect(x: 100, y: 100, width: 800, height: 600))
  // 4:3 of 800 high is wider than the display
  do { let taken = cropper.setHeight("800"); #expect(!taken) }
  #expect(cropper.selection == Rect(x: 0, y: 50, width: 1000, height: 750))
}

@Test func selectsAWindowAndTheWholeDisplay() {
  var cropper = model()
  cropper.isRatioLocked = true
  cropper.selectApp("Notes", frame: Rect(x: -50, y: 600, width: 450, height: 400))
  #expect(cropper.selectedApp == "Notes")
  #expect(cropper.selection == Rect(x: 0, y: 600, width: 400, height: 200))
  #expect(cropper.ratio == [2, 1])

  cropper.enterFullscreen()
  #expect(cropper.selection == Rect(x: 0, y: 0, width: 1000, height: 800))
  #expect(cropper.selectedApp.isEmpty)
  #expect(!cropper.showsHandles)

  // The whole display is not moved or resized
  cropper.startMoving(x: 10, y: 10)
  cropper.startResizing(Handle(top: true))
  #expect(!cropper.isDragging)

  cropper.exitFullscreen()
  #expect(cropper.selection == Rect(x: 0, y: 600, width: 400, height: 200))

  cropper.deactivate()
  #expect(!cropper.hasSelection)
}

@Test func placesTheActionBar() {
  var bar = ActionBarModel(screenWidth: 1000, screenHeight: 800)
  #expect(bar.x == 268)
  #expect(bar.y == 640)

  bar.startMoving(x: 300, y: 650)
  bar.drag(x: 310, y: 700)
  #expect(bar.x == 278)
  #expect(bar.y == 690)
  // 64 high: not below the display
  bar.drag(x: 310, y: 900)
  #expect(bar.y == 690)
  do { let taken = bar.endDrag(); #expect(taken) }
  do { let taken = bar.endDrag(); #expect(!taken) }

  #expect(ActionBarModel(screenWidth: 1000, screenHeight: 800, saved: (x: 20, y: 30)).x == 20)
  // Left on a larger display
  #expect(ActionBarModel(screenWidth: 1000, screenHeight: 800, saved: (x: 900, y: 30)).x == 268)
}
