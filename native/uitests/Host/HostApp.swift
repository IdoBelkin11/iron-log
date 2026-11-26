import SwiftUI

/// Empty host for the UI test bundle; the test drives the real Iron Log app by bundle ID.
@main
struct HostApp: App {
    var body: some Scene { WindowGroup { Text("Iron Log UI test host") } }
}
