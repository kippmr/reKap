import CoreMedia

/// Maps capture-clock timestamps onto a gapless output timeline: time zero is the first frame and
/// every paused interval is cut out, so the frame after a resume lands exactly where the pause began.
struct PauseTimeline {
    enum Mapping: Equatable {
        case time(CMTime)
        /// The sample belongs to a pause that is still open.
        case paused
        /// Before the origin, or a late sample from inside an already closed pause.
        case discard
    }

    private(set) var origin: CMTime?
    private var pausedTotal = CMTime.zero
    private var pauseStart: CMTime?
    private var lastPause: (start: CMTime, end: CMTime)?

    var isPaused: Bool { pauseStart != nil }
    var hasStarted: Bool { origin != nil }

    mutating func start(at time: CMTime) {
        origin = time
        pausedTotal = .zero
        lastPause = nil
        if pauseStart != nil { pauseStart = time }
    }

    mutating func pause(at time: CMTime) {
        guard pauseStart == nil else { return }
        pauseStart = origin.map { max(time, $0) } ?? time
    }

    mutating func resume(at time: CMTime) {
        guard let start = pauseStart else { return }
        let end = max(time, start)
        pauseStart = nil
        guard origin != nil else { return }  // paused before the first frame: nothing to cut
        pausedTotal = pausedTotal + (end - start)
        lastPause = (start, end)
    }

    func map(_ time: CMTime) -> Mapping {
        guard let origin, time >= origin else { return pauseStart != nil ? .paused : .discard }
        if let pauseStart, time >= pauseStart { return .paused }
        var cut = pausedTotal
        if let lastPause, time < lastPause.end {
            if time >= lastPause.start { return .discard }
            cut = cut - (lastPause.end - lastPause.start)  // late sample from before that pause
        }
        return .time(time - origin - cut)
    }

    /// Output time for "now", clamped to the pause point while paused. Used to close the session.
    func mapEnd(_ time: CMTime) -> CMTime {
        guard let origin else { return .zero }
        let clamped = pauseStart.map { min($0, time) } ?? time
        return max(.zero, clamped - origin - pausedTotal)
    }
}
