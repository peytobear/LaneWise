import UIKit
import AVFoundation
import Capacitor

class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Between prompts, LaneWise leaves your music alone (mix, don't duck).
        // AudioDuckPlugin lowers it only while a direction is being spoken.
        AudioDuckPlugin.relaxSession()
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}

/// Lowers other apps' audio (music, podcasts) only while LaneWise speaks, then hands the
/// volume back. JS calls duck() before an utterance and unduck() after the last one ends.
@objc(AudioDuckPlugin)
public class AudioDuckPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AudioDuckPlugin"
    public let jsName = "AudioDuck"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "duck", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unduck", returnType: CAPPluginReturnPromise),
    ]

    /// Idle: play nicely alongside other audio without changing its volume.
    static func relaxSession() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
    }

    @objc func duck(_ call: CAPPluginCall) {
        let s = AVAudioSession.sharedInstance()
        do {
            // Music gets quieter; spoken-word apps (podcasts, audiobooks) pause and resume.
            try s.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
            try s.setActive(true)
            call.resolve()
        } catch {
            call.reject("duck failed: \(error.localizedDescription)")
        }
    }

    @objc func unduck(_ call: CAPPluginCall) {
        // Deactivating with notifyOthers tells the music app to come back up to its volume.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        AudioDuckPlugin.relaxSession()
        call.resolve()
    }
}
