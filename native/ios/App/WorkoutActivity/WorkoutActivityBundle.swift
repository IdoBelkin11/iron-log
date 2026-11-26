import SwiftUI
import WidgetKit

/// Iron Log's widget extension. It holds only the workout Live Activity (no Home Screen widgets).
@main
struct WorkoutActivityBundle: WidgetBundle {
    var body: some Widget {
        WorkoutLiveActivity()
    }
}
