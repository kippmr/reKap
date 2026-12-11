// The executable of reKap.app. Everything is in ReKapApp, where the tests can reach it.
import ReKapApp

MainActor.assumeIsolated { runApp() }
