import Capacitor
import UIKit

/// Capacitor's web view controller, plus Iron Log's own plugin (Live Activity bridge, backup file, share sheet).
/// Main.storyboard uses this class instead of CAPBridgeViewController.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(IronLogPlugin())
    }
}
