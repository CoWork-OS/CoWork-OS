import Foundation
import AppKit
import ApplicationServices
import ScreenCaptureKit

struct BridgeFailure: Error {
	let message: String
	let code: String
	/// Optional machine-readable detail for a code (for example `user_input_overlap`
	/// under `outcome_unknown`). Serialized only when set.
	var reason: String? = nil
}

final class AXRefStore {
	private var nextId: UInt64 = 0
	private var windows: [String: AXUIElement] = [:]
	private var elements: [String: AXUIElement] = [:]

	func storeWindow(_ window: AXUIElement) -> String {
		nextId += 1
		let ref = "w\(nextId)"
		windows[ref] = window
		return ref
	}

	func storeElement(_ element: AXUIElement) -> String {
		nextId += 1
		let ref = "e\(nextId)"
		elements[ref] = element
		return ref
	}

	func window(for ref: String) -> AXUIElement? {
		windows[ref]
	}

	func element(for ref: String) -> AXUIElement? {
		elements[ref]
	}
}

private struct CGWindowCandidate {
	let windowId: UInt32
	let title: String
	let bounds: CGRect
	let isOnscreen: Bool
}

final class Box<T> {
	var value: T
	init(_ value: T) {
		self.value = value
	}
}

final class Bridge {
	private let refStore = AXRefStore()
	private var stdinBuffer = Data()
	private lazy var background = BackgroundController(capture: { [unowned self] id in try self.captureWindow(windowId: id) })

	func run() {
		while true {
			autoreleasepool {
				let data = FileHandle.standardInput.availableData
				if data.isEmpty {
					exit(0)
				}
				stdinBuffer.append(data)
				processBufferedInput()
			}
		}
	}

	private func processBufferedInput() {
		let newline = Data([0x0A])
		while let range = stdinBuffer.range(of: newline) {
			let lineData = stdinBuffer.subdata(in: 0..<range.lowerBound)
			stdinBuffer.removeSubrange(0..<range.upperBound)

			guard !lineData.isEmpty else { continue }
			guard let line = String(data: lineData, encoding: .utf8) else { continue }
			handleLine(line)
		}
	}

	private func handleLine(_ line: String) {
		let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty else { return }

		let fallbackId = "invalid"
		do {
			guard let jsonData = trimmed.data(using: .utf8) else {
				throw BridgeFailure(message: "Input was not valid UTF-8", code: "invalid_request")
			}
			guard let object = try JSONSerialization.jsonObject(with: jsonData) as? [String: Any] else {
				throw BridgeFailure(message: "Request must be a JSON object", code: "invalid_request")
			}
			let id = (object["id"] as? String) ?? fallbackId

			do {
				let result = try handleRequest(object)
				send([
					"id": id,
					"ok": true,
					"result": result,
				])
			} catch let failure as BridgeFailure {
				var error: [String: Any] = [
					"message": failure.message,
					"code": failure.code,
				]
				if let reason = failure.reason {
					error["reason"] = reason
				}
				send([
					"id": id,
					"ok": false,
					"error": error,
				])
			} catch {
				send([
					"id": id,
					"ok": false,
					"error": [
						"message": error.localizedDescription,
						"code": "internal_error",
					],
				])
			}
		} catch let failure as BridgeFailure {
			send([
				"id": fallbackId,
				"ok": false,
				"error": [
					"message": failure.message,
					"code": failure.code,
				],
			])
		} catch {
			send([
				"id": fallbackId,
				"ok": false,
				"error": [
					"message": error.localizedDescription,
					"code": "internal_error",
				],
			])
		}
	}

	private func send(_ payload: [String: Any]) {
		guard JSONSerialization.isValidJSONObject(payload),
			let data = try? JSONSerialization.data(withJSONObject: payload),
			let line = String(data: data, encoding: .utf8)
		else {
			return
		}

		if let out = (line + "\n").data(using: .utf8) {
			FileHandle.standardOutput.write(out)
		}
	}

	private func handleRequest(_ request: [String: Any]) throws -> Any {
		let cmd = try stringArg(request, "cmd")

		switch cmd {
		case "background":
			return try background.handle(request)
		case "checkPermissions":
			return checkPermissions()
		case "openPermissionPane":
			return try openPermissionPane(request)
		case "listApps":
			return listApps()
		case "listWindows":
			return try listWindows(pid: Int32(try intArg(request, "pid")))
		case "getFrontmost":
			return try getFrontmost()
		case "screenshot":
			return try screenshot(request)
		case "mouseClick":
			return try mouseClick(request)
		case "mouseMove":
			return try mouseMove(request)
		case "mouseDrag":
			return try mouseDrag(request)
		case "scrollAtPoint":
			return try scrollAtPoint(request)
		case "axPressAtPoint":
			return try axPressAtPoint(request)
		case "axDescribeAtPoint":
			return try axDescribeAtPoint(request)
		case "axFindTextInput":
			return try axFindTextInput(request)
		case "axFocusTextInput":
			return try axFocusTextInput(request)
		case "axFindFocusableElement":
			return try axFindFocusableElement(request)
		case "axFindActionableElement":
			return try axFindActionableElement(request)
		case "axFocusAtPoint":
			return try axFocusAtPoint(request)
		case "focusedElement":
			return try focusedElement(request)
		case "setValue":
			return try setValue(request)
		case "typeText":
			return try typeText(request)
		case "keyPress":
			return try keyPress(request)
		case "activateApp":
			return try activateApp(request)
		case "raiseWindow":
			return try raiseWindow(request)
		case "unminimizeWindow":
			return try unminimizeWindow(request)
		default:
			throw BridgeFailure(message: "Unknown command '\(cmd)'", code: "unknown_command")
		}
	}

	private func stringArg(_ request: [String: Any], _ key: String) throws -> String {
		if let value = request[key] as? String {
			return value
		}
		throw BridgeFailure(message: "Missing string argument '\(key)'", code: "invalid_args")
	}

	private func intArg(_ request: [String: Any], _ key: String) throws -> Int {
		if let value = request[key] as? Int {
			return value
		}
		if let value = request[key] as? NSNumber {
			return value.intValue
		}
		if let value = request[key] as? Double {
			return Int(value)
		}
		throw BridgeFailure(message: "Missing integer argument '\(key)'", code: "invalid_args")
	}

	private func optionalIntArg(_ request: [String: Any], _ key: String) -> Int? {
		if let value = request[key] as? Int {
			return value
		}
		if let value = request[key] as? NSNumber {
			return value.intValue
		}
		if let value = request[key] as? Double {
			return Int(value)
		}
		return nil
	}

	private func doubleArg(_ request: [String: Any], _ key: String) throws -> Double {
		if let value = request[key] as? Double {
			return value
		}
		if let value = request[key] as? NSNumber {
			return value.doubleValue
		}
		if let value = request[key] as? Int {
			return Double(value)
		}
		throw BridgeFailure(message: "Missing numeric argument '\(key)'", code: "invalid_args")
	}

	private func stringArrayArg(_ request: [String: Any], _ key: String) throws -> [String] {
		guard let values = request[key] as? [Any] else {
			throw BridgeFailure(message: "Missing string array argument '\(key)'", code: "invalid_args")
		}
		let strings = values.compactMap { $0 as? String }
		guard strings.count == values.count else {
			throw BridgeFailure(message: "Argument '\(key)' must contain only strings", code: "invalid_args")
		}
		return strings
	}

	private func checkPermissions() -> [String: Any] {
		let accessibility = AXIsProcessTrusted()
		let screenRecording: Bool
		if #available(macOS 10.15, *) {
			screenRecording = CGPreflightScreenCaptureAccess()
		} else {
			screenRecording = true
		}
		return [
			"accessibility": accessibility,
			"screenRecording": screenRecording,
		]
	}

	private func openPermissionPane(_ request: [String: Any]) throws -> [String: Any] {
		let kind = try stringArg(request, "kind")
		let urlString: String
		switch kind {
		case "accessibility":
			urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
		case "screenRecording", "screenrecording":
			urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
		default:
			throw BridgeFailure(message: "Unknown permission pane '\(kind)'", code: "invalid_args")
		}

		guard let url = URL(string: urlString) else {
			throw BridgeFailure(message: "Invalid permission pane URL", code: "internal_error")
		}
		return ["opened": NSWorkspace.shared.open(url)]
	}

	private func listApps() -> [[String: Any]] {
		let frontmostPid = liveFrontmostApplication()?.processIdentifier
		let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
		return apps.map { app in
			var data: [String: Any] = [
				"appName": app.localizedName ?? "Unknown App",
				"pid": Int(app.processIdentifier),
				"isFrontmost": app.processIdentifier == frontmostPid,
			]
			if let bundleId = app.bundleIdentifier {
				data["bundleId"] = bundleId
			}
			return data
		}
	}

	private func getFrontmost() throws -> [String: Any] {
		guard let app = liveFrontmostApplication() else {
			throw BridgeFailure(message: "No frontmost app available", code: "frontmost_unavailable")
		}
		let pid = app.processIdentifier
		let windows = try listWindows(pid: pid)

		var result: [String: Any] = [
			"appName": app.localizedName ?? "Unknown App",
			"pid": Int(pid),
		]
		if let bundleId = app.bundleIdentifier {
			result["bundleId"] = bundleId
		}

		if let chosen = windows.sorted(by: { scoreWindow($0) > scoreWindow($1) }).first {
			result["windowTitle"] = (chosen["title"] as? String) ?? ""
			if let windowId = chosen["windowId"] {
				result["windowId"] = windowId
			}
		}
		return result
	}

	private func scoreWindow(_ window: [String: Any]) -> Int {
		var score = 0
		if (window["isFocused"] as? Bool) == true { score += 100 }
		if (window["isMain"] as? Bool) == true { score += 80 }
		if (window["isMinimized"] as? Bool) == false { score += 40 }
		if (window["isOnscreen"] as? Bool) == true { score += 20 }
		if window["windowId"] != nil { score += 10 }
		return score
	}

	private func listWindows(pid: Int32) throws -> [[String: Any]] {
		let appElement = AXUIElementCreateApplication(pid)
		let (inventoryStatus, windows) = axWindowInventory(appElement)
		guard inventoryStatus == .success else {
			throw BridgeFailure(message: "Accessibility window inventory failed (AX error \(inventoryStatus.rawValue)); no window state was changed", code: "ax_inventory_failed")
		}
		let candidates = cgWindowCandidates(pid: pid)
		if windows.isEmpty && !candidates.isEmpty {
			throw BridgeFailure(message: "WindowServer reports app windows but Accessibility has not supplied their identities", code: "ax_inventory_unavailable")
		}
		var usedIds = Set<UInt32>()

		var output: [[String: Any]] = []
		for window in windows {
			let title = stringAttribute(window, attribute: kAXTitleAttribute as CFString) ?? ""
			let frame = frameForWindow(window)
			let candidate = bestCandidate(frame: frame, title: title, candidates: candidates, usedIds: usedIds)
			if let candidate {
				usedIds.insert(candidate.windowId)
			}

			let isMinimized = boolAttribute(window, attribute: kAXMinimizedAttribute as CFString) ?? false
			let isMain = boolAttribute(window, attribute: kAXMainAttribute as CFString) ?? false
			let isFocused = boolAttribute(window, attribute: kAXFocusedAttribute as CFString) ?? false
			let scale = displayScaleFactor(for: frame)

			var item: [String: Any] = [
				"title": title,
				"framePoints": [
					"x": frame.origin.x,
					"y": frame.origin.y,
					"w": frame.size.width,
					"h": frame.size.height,
				],
				"scaleFactor": scale,
				"isMinimized": isMinimized,
				"isOnscreen": candidate?.isOnscreen ?? !isMinimized,
				"isMain": isMain,
				"isFocused": isFocused,
			]
			if let candidate {
				item["windowId"] = Int(candidate.windowId)
			}
			output.append(item)
		}
		return output
	}

	private func screenshot(_ request: [String: Any]) throws -> [String: Any] {
		let windowId = UInt32(try intArg(request, "windowId"))
		return try captureWindow(windowId: windowId)
	}

	private func mouseButtonSpec(_ name: String) throws -> (button: CGMouseButton, down: CGEventType, up: CGEventType) {
		switch name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
		case "left", "":
			return (.left, .leftMouseDown, .leftMouseUp)
		case "right":
			return (.right, .rightMouseDown, .rightMouseUp)
		case "wheel", "middle":
			return (.center, .otherMouseDown, .otherMouseUp)
		case "back":
			return (CGMouseButton(rawValue: 3)!, .otherMouseDown, .otherMouseUp)
		case "forward":
			return (CGMouseButton(rawValue: 4)!, .otherMouseDown, .otherMouseUp)
		default:
			throw BridgeFailure(message: "Unsupported mouse button '\(name)'", code: "invalid_args")
		}
	}

	private func mouseClick(_ request: [String: Any]) throws -> [String: Any] {
		let windowId = UInt32(try intArg(request, "windowId"))
		let x = try doubleArg(request, "x")
		let y = try doubleArg(request, "y")
		let buttonName = (request["button"] as? String) ?? "left"
		let clickCount = max(1, optionalIntArg(request, "clickCount") ?? 1)
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "mouseClick requires pid", code: "pid_required")
		}
		let captureWidth = max(1.0, (try? doubleArg(request, "captureWidth")) ?? 1.0)
		let captureHeight = max(1.0, (try? doubleArg(request, "captureHeight")) ?? 1.0)
		let point = try mapWindowPoint(windowId: windowId, x: x, y: y, captureWidth: captureWidth, captureHeight: captureHeight)
		let spec = try mouseButtonSpec(buttonName)
		try postMouseClick(at: point, pid: targetPid, button: spec.button, downType: spec.down, upType: spec.up, clickCount: clickCount)
		return ["clicked": true]
	}

	private func mouseMove(_ request: [String: Any]) throws -> [String: Any] {
		let windowId = UInt32(try intArg(request, "windowId"))
		let x = try doubleArg(request, "x")
		let y = try doubleArg(request, "y")
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "mouseMove requires pid", code: "pid_required")
		}
		let captureWidth = max(1.0, (try? doubleArg(request, "captureWidth")) ?? 1.0)
		let captureHeight = max(1.0, (try? doubleArg(request, "captureHeight")) ?? 1.0)
		let point = try mapWindowPoint(windowId: windowId, x: x, y: y, captureWidth: captureWidth, captureHeight: captureHeight)
		try postMouseMove(to: point, pid: targetPid)
		return ["moved": true]
	}

	private func mouseDrag(_ request: [String: Any]) throws -> [String: Any] {
		let windowId = UInt32(try intArg(request, "windowId"))
		guard let rawPath = request["path"] as? [Any], rawPath.count >= 2 else {
			throw BridgeFailure(message: "mouseDrag requires a path with at least two points", code: "invalid_args")
		}
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "mouseDrag requires pid", code: "pid_required")
		}
		let captureWidth = max(1.0, (try? doubleArg(request, "captureWidth")) ?? 1.0)
		let captureHeight = max(1.0, (try? doubleArg(request, "captureHeight")) ?? 1.0)
		let points: [CGPoint] = try rawPath.map { raw in
			guard let point = raw as? [String: Any] else {
				throw BridgeFailure(message: "mouseDrag path must contain point objects", code: "invalid_args")
			}
			let x = try doubleArg(point, "x")
			let y = try doubleArg(point, "y")
			return try mapWindowPoint(
				windowId: windowId,
				x: x,
				y: y,
				captureWidth: captureWidth,
				captureHeight: captureHeight
			)
		}
		try postMouseDrag(through: points, pid: targetPid)
		return ["dragged": true]
	}

	private func scrollAtPoint(_ request: [String: Any]) throws -> [String: Any] {
		let windowId = UInt32(try intArg(request, "windowId"))
		let x = try doubleArg(request, "x")
		let y = try doubleArg(request, "y")
		let scrollX = try intArg(request, "scrollX")
		let scrollY = try intArg(request, "scrollY")
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "scrollAtPoint requires pid", code: "pid_required")
		}
		let captureWidth = max(1.0, (try? doubleArg(request, "captureWidth")) ?? 1.0)
		let captureHeight = max(1.0, (try? doubleArg(request, "captureHeight")) ?? 1.0)
		let point = try mapWindowPoint(windowId: windowId, x: x, y: y, captureWidth: captureWidth, captureHeight: captureHeight)
		try postScroll(at: point, pid: targetPid, scrollX: scrollX, scrollY: scrollY)
		return ["scrolled": true]
	}

	private func axPressAtPoint(_ request: [String: Any]) throws -> [String: Any] {
		let windowId = UInt32(try intArg(request, "windowId"))
		let x = try doubleArg(request, "x")
		let y = try doubleArg(request, "y")
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "axPressAtPoint requires pid", code: "pid_required")
		}
		let captureWidth = max(1.0, (try? doubleArg(request, "captureWidth")) ?? 1.0)
		let captureHeight = max(1.0, (try? doubleArg(request, "captureHeight")) ?? 1.0)

		let point = try mapWindowPoint(windowId: windowId, x: x, y: y, captureWidth: captureWidth, captureHeight: captureHeight)
		guard let hitElement = hitTestElement(at: point) else {
			return ["pressed": false, "reason": "hit_test_failed"]
		}

		let result = performActionOrAncestor(startingAt: hitElement, action: kAXPressAction as CFString, targetPid: targetPid)
		var output: [String: Any] = ["pressed": result["performed"] as? Bool ?? false]
		if let reason = result["reason"] as? String {
			output["reason"] = reason
		}
		return output
	}

	private func axDescribeAtPoint(_ request: [String: Any]) throws -> [String: Any] {
		let windowId = UInt32(try intArg(request, "windowId"))
		let x = try doubleArg(request, "x")
		let y = try doubleArg(request, "y")
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "axDescribeAtPoint requires pid", code: "pid_required")
		}
		let captureWidth = max(1.0, (try? doubleArg(request, "captureWidth")) ?? 1.0)
		let captureHeight = max(1.0, (try? doubleArg(request, "captureHeight")) ?? 1.0)

		let point = try mapWindowPoint(windowId: windowId, x: x, y: y, captureWidth: captureWidth, captureHeight: captureHeight)
		guard let hitElement = hitTestElement(at: point) else {
			return ["exists": false, "reason": "hit_test_failed"]
		}
		return describeElementOrAncestor(startingAt: hitElement, targetPid: targetPid)
	}

	private func axFindTextInput(_ request: [String: Any]) throws -> [String: Any] {
		let pid = Int32(try intArg(request, "pid"))
		let windowId = optionalIntArg(request, "windowId").map { UInt32($0) }
		guard let window = windowElement(pid: pid, windowId: windowId) else {
			return ["found": false, "reason": "window_not_found"]
		}
		let textRoles: Set<String> = [
			"AXTextField", "AXTextArea", "AXTextView", "AXSearchField", "AXComboBox", "AXEditableText", "AXSecureTextField",
		]
		let elements = collectDescendants(startingAt: window, maxDepth: 8)
		let ranked = elements.compactMap { candidate -> (AXUIElement, Double)? in
			let role = self.stringAttribute(candidate, attribute: kAXRoleAttribute as CFString) ?? ""
			var valueSettable = DarwinBoolean(false)
			let valueStatus = AXUIElementIsAttributeSettable(candidate, kAXValueAttribute as CFString, &valueSettable)
			let canSetValue = valueStatus == .success && valueSettable.boolValue
			guard textRoles.contains(role) || canSetValue else { return nil }
			return (candidate, self.scoreTextInputElement(candidate, role: role))
		}.sorted { $0.1 > $1.1 }
		guard let best = ranked.first else {
			return ["found": false, "reason": "no_text_input"]
		}
		return rankedElementPayload(best: best, ranked: ranked, key: "found")
	}

	private func axFocusTextInput(_ request: [String: Any]) throws -> [String: Any] {
		let found = try axFindTextInput(request)
		guard (found["found"] as? Bool) == true, let elementRef = found["elementRef"] as? String else {
			return found
		}
		guard let element = refStore.element(for: elementRef) else {
			return ["focused": false, "reason": "element_ref_invalid"]
		}
		var settable = DarwinBoolean(false)
		let status = AXUIElementIsAttributeSettable(element, kAXFocusedAttribute as CFString, &settable)
		guard status == .success && settable.boolValue else {
			var payload = found
			payload["focused"] = false
			payload["reason"] = "not_focusable"
			return payload
		}
		let setStatus = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
		var payload = found
		payload["focused"] = (setStatus == .success)
		if setStatus != .success {
			payload["reason"] = "focus_failed"
		}
		return payload
	}

	private func axFindFocusableElement(_ request: [String: Any]) throws -> [String: Any] {
		let pid = Int32(try intArg(request, "pid"))
		let windowId = optionalIntArg(request, "windowId").map { UInt32($0) }
		let preferredRoles = Set((request["roles"] as? [String] ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) })
		guard let window = windowElement(pid: pid, windowId: windowId) else {
			return ["found": false, "reason": "window_not_found"]
		}
		let elements = collectDescendants(startingAt: window, maxDepth: 8)
		let ranked = elements.compactMap { candidate -> (AXUIElement, Double)? in
			let role = self.stringAttribute(candidate, attribute: kAXRoleAttribute as CFString) ?? ""
			if !preferredRoles.isEmpty && !preferredRoles.contains(role) { return nil }
			var focusedSettable = DarwinBoolean(false)
			let focusStatus = AXUIElementIsAttributeSettable(candidate, kAXFocusedAttribute as CFString, &focusedSettable)
			let canFocus = focusStatus == .success && focusedSettable.boolValue
			let canPress = self.supportsPressAction(candidate)
			guard canFocus || canPress else { return nil }
			return (
				candidate,
				self.scoreFocusableElement(
					candidate,
					role: role,
					canFocus: canFocus,
					canPress: canPress,
					preferredRoles: preferredRoles
				)
			)
		}.sorted { $0.1 > $1.1 }
		guard let best = ranked.first else {
			return ["found": false, "reason": "no_focusable_element"]
		}
		return rankedElementPayload(best: best, ranked: ranked, key: "found")
	}

	private func axFindActionableElement(_ request: [String: Any]) throws -> [String: Any] {
		let pid = Int32(try intArg(request, "pid"))
		let windowId = optionalIntArg(request, "windowId").map { UInt32($0) }
		let preferredRoles = Set((request["roles"] as? [String] ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) })
		guard let window = windowElement(pid: pid, windowId: windowId) else {
			return ["found": false, "reason": "window_not_found"]
		}
		let elements = collectDescendants(startingAt: window, maxDepth: 8)
		let ranked = elements.compactMap { candidate -> (AXUIElement, Double)? in
			let role = self.stringAttribute(candidate, attribute: kAXRoleAttribute as CFString) ?? ""
			if !preferredRoles.isEmpty && !preferredRoles.contains(role) { return nil }
			let actions = self.actionNames(candidate)
			guard !actions.isEmpty else { return nil }
			return (candidate, self.scoreActionableElement(candidate, role: role, actions: actions, preferredRoles: preferredRoles))
		}.sorted { $0.1 > $1.1 }
		guard let best = ranked.first else {
			return ["found": false, "reason": "no_actionable_element"]
		}
		return rankedElementPayload(best: best, ranked: ranked, key: "found")
	}

	private func axFocusAtPoint(_ request: [String: Any]) throws -> [String: Any] {
		let windowId = UInt32(try intArg(request, "windowId"))
		let x = try doubleArg(request, "x")
		let y = try doubleArg(request, "y")
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "axFocusAtPoint requires pid", code: "pid_required")
		}
		let captureWidth = max(1.0, (try? doubleArg(request, "captureWidth")) ?? 1.0)
		let captureHeight = max(1.0, (try? doubleArg(request, "captureHeight")) ?? 1.0)

		let point = try mapWindowPoint(windowId: windowId, x: x, y: y, captureWidth: captureWidth, captureHeight: captureHeight)
		guard let hitElement = hitTestElement(at: point) else {
			return ["focused": false, "reason": "hit_test_failed"]
		}

		return focusElementOrAncestor(startingAt: hitElement, targetPid: targetPid)
	}

	private func focusedElement(_ request: [String: Any]) throws -> [String: Any] {
		let pid = Int32(try intArg(request, "pid"))
		let app = AXUIElementCreateApplication(pid)
		guard let focusedValue = copyAttribute(app, attribute: kAXFocusedUIElementAttribute as CFString),
			let element = asAXElement(focusedValue)
		else {
			return ["exists": false]
		}

		let role = stringAttribute(element, attribute: kAXRoleAttribute as CFString) ?? ""
		let subrole = stringAttribute(element, attribute: kAXSubroleAttribute as CFString) ?? ""
		let secure = role == "AXSecureTextField" || subrole == "AXSecureTextField"

		var settable = DarwinBoolean(false)
		let settableStatus = AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable)
		let canSetValue = settableStatus == .success && settable.boolValue

		let textRoles: Set<String> = [
			"AXTextField",
			"AXTextArea",
			"AXTextView",
			"AXSearchField",
			"AXComboBox",
			"AXEditableText",
			"AXSecureTextField",
		]

		let isTextInput = textRoles.contains(role) || canSetValue
		let elementRef = refStore.storeElement(element)

		return [
			"exists": true,
			"elementRef": elementRef,
			"role": role,
			"subrole": subrole,
			"isTextInput": isTextInput,
			"isSecure": secure,
			"canSetValue": canSetValue,
		]
	}

	private func setValue(_ request: [String: Any]) throws -> [String: Any] {
		let elementRef = try stringArg(request, "elementRef")
		let value = try stringArg(request, "value")
		guard let element = refStore.element(for: elementRef) else {
			throw BridgeFailure(message: "Element reference is no longer valid", code: "element_ref_invalid")
		}

		let status = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, value as CFTypeRef)
		if status != .success {
			throw BridgeFailure(message: "Failed to set value (AX error \(status.rawValue))", code: "set_value_failed")
		}
		return ["set": true]
	}

	private func typeText(_ request: [String: Any]) throws -> [String: Any] {
		let text = try stringArg(request, "text")
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "typeText requires pid", code: "pid_required")
		}
		try postUnicodeText(text, pid: targetPid)
		return ["typed": true]
	}

	private func keyPress(_ request: [String: Any]) throws -> [String: Any] {
		guard let targetPid = optionalIntArg(request, "pid").map({ Int32($0) }) else {
			throw BridgeFailure(message: "keyPress requires pid", code: "pid_required")
		}
		let keyCode = optionalIntArg(request, "keyCode")
		let keyText = request["keyText"] as? String
		let modifiers = (try? stringArrayArg(request, "modifiers")) ?? []
		try postKeyPress(pid: targetPid, keyCode: keyCode, keyText: keyText, modifiers: modifiers)
		return ["pressed": true]
	}

	private func activateApp(_ request: [String: Any]) throws -> [String: Any] {
		let pid = Int32(try intArg(request, "pid"))
		guard let app = NSRunningApplication(processIdentifier: pid) else {
			throw BridgeFailure(message: "Target application is not running", code: "app_not_found")
		}
		let activated = app.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
		return ["activated": activated]
	}

	private func raiseWindow(_ request: [String: Any]) throws -> [String: Any] {
		let pid = Int32(try intArg(request, "pid"))
		let windowId = optionalIntArg(request, "windowId").map { UInt32($0) }
		guard let window = windowElement(pid: pid, windowId: windowId) else {
			return ["raised": false, "reason": "window_not_found"]
		}

		var raised = false
		var settable = DarwinBoolean(false)
		let mainStatus = AXUIElementIsAttributeSettable(window, kAXMainAttribute as CFString, &settable)
		if mainStatus == .success && settable.boolValue {
			let setStatus = AXUIElementSetAttributeValue(window, kAXMainAttribute as CFString, kCFBooleanTrue)
			if setStatus == .success {
				raised = true
			}
		}
		let focusStatus = AXUIElementIsAttributeSettable(window, kAXFocusedAttribute as CFString, &settable)
		if focusStatus == .success && settable.boolValue {
			let setStatus = AXUIElementSetAttributeValue(window, kAXFocusedAttribute as CFString, kCFBooleanTrue)
			if setStatus == .success {
				raised = true
			}
		}
		return ["raised": raised]
	}

	private func unminimizeWindow(_ request: [String: Any]) throws -> [String: Any] {
		let pid = Int32(try intArg(request, "pid"))
		let windowId = optionalIntArg(request, "windowId").map { UInt32($0) }
		guard let window = windowElement(pid: pid, windowId: windowId) else {
			return ["unminimized": false, "reason": "window_not_found"]
		}
		let minimized = boolAttribute(window, attribute: kAXMinimizedAttribute as CFString) ?? false
		if !minimized {
			return ["unminimized": true]
		}
		let status = AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
		return ["unminimized": status == .success]
	}

	private func hitTestElement(at point: CGPoint) -> AXUIElement? {
		let systemWide = AXUIElementCreateSystemWide()
		var hitElement: AXUIElement?
		let status = AXUIElementCopyElementAtPosition(systemWide, Float(point.x), Float(point.y), &hitElement)
		guard status == .success, let hitElement else { return nil }
		return hitElement
	}

	private func performActionOrAncestor(startingAt element: AXUIElement, action: CFString, targetPid: Int32) -> [String: Any] {
		var current: AXUIElement? = element
		var depth = 0

		while let candidate = current, depth < 10 {
			if let pid = pidForElement(candidate), pid != targetPid {
				return ["performed": false, "reason": "pid_mismatch", "ownerPid": Int(pid)]
			}

			if supportsAction(candidate, action: action) {
				let actionStatus = AXUIElementPerformAction(candidate, action)
				if actionStatus == .success {
					return ["performed": true]
				}
			}

			current = parentElement(candidate)
			depth += 1
		}

		return ["performed": false, "reason": "no_matching_action"]
	}

	private func describeElementOrAncestor(startingAt element: AXUIElement, targetPid: Int32) -> [String: Any] {
		var current: AXUIElement? = element
		var depth = 0
		var chain: [[String: Any]] = []

		while let candidate = current, depth < 10 {
			let pid = pidForElement(candidate)
			let role = stringAttribute(candidate, attribute: kAXRoleAttribute as CFString) ?? ""
			let subrole = stringAttribute(candidate, attribute: kAXSubroleAttribute as CFString) ?? ""
			let title = stringAttribute(candidate, attribute: kAXTitleAttribute as CFString) ?? ""
			let valueString = stringAttribute(candidate, attribute: kAXValueAttribute as CFString) ?? ""
			var focusedSettable = DarwinBoolean(false)
			let focusStatus = AXUIElementIsAttributeSettable(candidate, kAXFocusedAttribute as CFString, &focusedSettable)
			var valueSettable = DarwinBoolean(false)
			let valueStatus = AXUIElementIsAttributeSettable(candidate, kAXValueAttribute as CFString, &valueSettable)
			chain.append([
				"depth": depth,
				"pid": pid as Any,
				"role": role,
				"subrole": subrole,
				"title": title,
				"value": valueString,
				"actions": actionNames(candidate),
				"focusSettable": focusStatus == .success && focusedSettable.boolValue,
				"valueSettable": valueStatus == .success && valueSettable.boolValue,
			])
			if let pid, pid != targetPid {
				return ["exists": true, "reason": "pid_mismatch", "ownerPid": Int(pid), "chain": chain]
			}
			current = parentElement(candidate)
			depth += 1
		}

		return ["exists": true, "chain": chain]
	}

	private func focusElementOrAncestor(startingAt element: AXUIElement, targetPid: Int32) -> [String: Any] {
		var current: AXUIElement? = element
		var depth = 0

		while let candidate = current, depth < 10 {
			if let pid = pidForElement(candidate), pid != targetPid {
				return ["focused": false, "reason": "pid_mismatch", "ownerPid": Int(pid)]
			}

			var settable = DarwinBoolean(false)
			let status = AXUIElementIsAttributeSettable(candidate, kAXFocusedAttribute as CFString, &settable)
			if status == .success && settable.boolValue {
				let setStatus = AXUIElementSetAttributeValue(candidate, kAXFocusedAttribute as CFString, kCFBooleanTrue)
				if setStatus == .success {
					return ["focused": true]
				}
			}

			current = parentElement(candidate)
			depth += 1
		}

		return ["focused": false, "reason": "no_focusable_ancestor"]
	}

	private func windowElement(pid: Int32, windowId: UInt32?) -> AXUIElement? {
		let appElement = AXUIElementCreateApplication(pid)
		let windows = axWindowInventory(appElement).1
		guard !windows.isEmpty else { return nil }
		guard let windowId else {
			return windows.first
		}
		let candidates = cgWindowCandidates(pid: pid)
		for window in windows {
			let title = stringAttribute(window, attribute: kAXTitleAttribute as CFString) ?? ""
			let frame = frameForWindow(window)
			if let candidate = bestCandidate(frame: frame, title: title, candidates: candidates, usedIds: []), candidate.windowId == windowId {
				return window
			}
		}
		return windows.first
	}

	private func findDescendant(startingAt root: AXUIElement, maxDepth: Int, predicate: (AXUIElement) -> Bool) -> AXUIElement? {
		collectDescendants(startingAt: root, maxDepth: maxDepth).first(where: predicate)
	}

	private func collectDescendants(startingAt root: AXUIElement, maxDepth: Int) -> [AXUIElement] {
		var queue: [(AXUIElement, Int)] = [(root, 0)]
		var index = 0
		var output: [AXUIElement] = []
		while index < queue.count {
			let (element, depth) = queue[index]
			index += 1
			output.append(element)
			if depth >= maxDepth { continue }
			let children = axElementArray(element, attribute: kAXChildrenAttribute as CFString)
			for child in children {
				queue.append((child, depth + 1))
			}
		}
		return output
	}

	private func scoreTextInputElement(_ element: AXUIElement, role: String) -> Double {
		var score = 0.0
		if role == "AXSearchField" { score += 120 }
		if role == "AXTextField" { score += 100 }
		if role == "AXComboBox" { score += 80 }
		if role == "AXTextArea" || role == "AXTextView" || role == "AXEditableText" { score += 70 }
		if role == "AXSecureTextField" { score -= 40 }
		if let frame = frameForElement(element) {
			score += min(120, Double(frame.width * frame.height) / 5000.0)
			if frame.width > 40 && frame.height > 16 { score += 20 }
			if frame.origin.y < 220 { score += 15 }
		} else {
			score -= 100
		}
		let title = stringAttribute(element, attribute: kAXTitleAttribute as CFString) ?? ""
		let value = stringAttribute(element, attribute: kAXValueAttribute as CFString) ?? ""
		if !title.isEmpty { score += 10 }
		if !value.isEmpty { score += 5 }
		return score
	}

	private func scoreFocusableElement(
		_ element: AXUIElement,
		role: String,
		canFocus: Bool,
		canPress: Bool,
		preferredRoles: Set<String>
	) -> Double {
		var score = 0.0
		if canPress { score += 80 }
		if canFocus { score += 70 }
		if !preferredRoles.isEmpty && preferredRoles.contains(role) { score += 40 }
		switch role {
		case "AXButton": score += 60
		case "AXTextField", "AXSearchField", "AXTextArea", "AXTextView": score += 50
		case "AXList", "AXOutline", "AXRow", "AXCell", "AXLink": score += 35
		case "AXGroup", "AXToolbar", "AXWindow", "AXApplication": score -= 60
		default: break
		}
		if let frame = frameForElement(element) {
			score += min(100, Double(frame.width * frame.height) / 6000.0)
			if frame.width > 24 && frame.height > 14 { score += 10 }
		} else {
			score -= 100
		}
		if !actionNames(element).isEmpty { score += 10 }
		return score
	}

	private func scoreActionableElement(
		_ element: AXUIElement,
		role: String,
		actions: [String],
		preferredRoles: Set<String>
	) -> Double {
		var score = 0.0
		if !preferredRoles.isEmpty && preferredRoles.contains(role) { score += 40 }
		if actions.contains(kAXPressAction as String) { score += 100 }
		if actions.contains(kAXShowMenuAction as String) { score += 50 }
		if actions.contains(kAXPickAction as String) { score += 45 }
		if actions.contains(kAXConfirmAction as String) { score += 35 }
		switch role {
		case "AXButton": score += 70
		case "AXLink": score += 60
		case "AXRow", "AXCell", "AXList", "AXOutline": score += 40
		case "AXGroup", "AXToolbar", "AXWindow", "AXApplication": score -= 60
		default: break
		}
		if let frame = frameForElement(element) {
			score += min(100, Double(frame.width * frame.height) / 6000.0)
			if frame.width > 20 && frame.height > 14 { score += 10 }
		} else {
			score -= 100
		}
		if !actions.isEmpty { score += Double(min(actions.count, 5) * 4) }
		return score
	}

	private func rankedElementPayload(best: (AXUIElement, Double), ranked: [(AXUIElement, Double)], key: String) -> [String: Any] {
		var payload = elementPayload(element: best.0, key: key, score: best.1)
		payload["confidence"] = confidenceLabel(ranked)
		payload["candidates"] = Array(ranked.prefix(3)).map { candidate, score in
			candidateSummary(element: candidate, score: score)
		}
		return payload
	}

	private func confidenceLabel(_ ranked: [(AXUIElement, Double)]) -> String {
		guard let first = ranked.first else { return "none" }
		guard ranked.count > 1 else { return "high" }
		let delta = first.1 - ranked[1].1
		if delta >= 40 { return "high" }
		if delta >= 15 { return "medium" }
		return "low"
	}

	private func candidateSummary(element: AXUIElement, score: Double) -> [String: Any] {
		let role = stringAttribute(element, attribute: kAXRoleAttribute as CFString) ?? ""
		let subrole = stringAttribute(element, attribute: kAXSubroleAttribute as CFString) ?? ""
		let title = stringAttribute(element, attribute: kAXTitleAttribute as CFString) ?? ""
		let value = stringAttribute(element, attribute: kAXValueAttribute as CFString) ?? ""
		var summary: [String: Any] = [
			"role": role,
			"subrole": subrole,
			"title": title,
			"value": value,
			"score": score,
			"actions": actionNames(element),
		]
		if let frame = frameForElement(element) {
			summary["frame"] = ["x": frame.origin.x, "y": frame.origin.y, "w": frame.width, "h": frame.height]
		}
		return summary
	}

	private func elementPayload(element: AXUIElement, key: String, score: Double? = nil) -> [String: Any] {
		let role = stringAttribute(element, attribute: kAXRoleAttribute as CFString) ?? ""
		let subrole = stringAttribute(element, attribute: kAXSubroleAttribute as CFString) ?? ""
		let title = stringAttribute(element, attribute: kAXTitleAttribute as CFString) ?? ""
		let value = stringAttribute(element, attribute: kAXValueAttribute as CFString) ?? ""
		let frame = frameForElement(element)
		let centerX = frame.map { $0.midX } ?? 0
		let centerY = frame.map { $0.midY } ?? 0
		var payload: [String: Any] = [
			key: true,
			"elementRef": refStore.storeElement(element),
			"role": role,
			"subrole": subrole,
			"title": title,
			"value": value,
			"actions": actionNames(element),
			"x": centerX,
			"y": centerY,
		]
		let secure = role == "AXSecureTextField" || subrole == "AXSecureTextField"
		var valueSettable = DarwinBoolean(false)
		let valueStatus = AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &valueSettable)
		payload["isSecure"] = secure
		payload["canSetValue"] = valueStatus == .success && valueSettable.boolValue
		if let frame {
			payload["frame"] = ["x": frame.origin.x, "y": frame.origin.y, "w": frame.width, "h": frame.height]
		}
		if let score {
			payload["score"] = score
		}
		return payload
	}

	private func frameForElement(_ element: AXUIElement) -> CGRect? {
		let origin = pointAttribute(element, attribute: kAXPositionAttribute as CFString)
		let size = sizeAttribute(element, attribute: kAXSizeAttribute as CFString)
		guard let origin, let size, size.width > 0, size.height > 0 else { return nil }
		return CGRect(origin: origin, size: size)
	}

	private func pidForElement(_ element: AXUIElement) -> Int32? {
		var pid: pid_t = 0
		let status = AXUIElementGetPid(element, &pid)
		guard status == .success else { return nil }
		return Int32(pid)
	}

	private func parentElement(_ element: AXUIElement) -> AXUIElement? {
		guard let value = copyAttribute(element, attribute: kAXParentAttribute as CFString) else {
			return nil
		}
		return asAXElement(value)
	}

	private func supportsAction(_ element: AXUIElement, action: CFString) -> Bool {
		actionNames(element).contains(action as String)
	}

	private func supportsPressAction(_ element: AXUIElement) -> Bool {
		supportsAction(element, action: kAXPressAction as CFString)
	}

	private func actionNames(_ element: AXUIElement) -> [String] {
		var actionsValue: CFArray?
		let status = AXUIElementCopyActionNames(element, &actionsValue)
		guard status == .success else { return [] }
		guard let actionsArray = actionsValue as? [AnyObject] else { return [] }
		return actionsArray.compactMap { $0 as? String }
	}

	private func copyAttribute(_ element: AXUIElement, attribute: CFString) -> AnyObject? {
		var value: AnyObject?
		let status = AXUIElementCopyAttributeValue(element, attribute, &value)
		guard status == .success else { return nil }
		return value
	}

	private func boolAttribute(_ element: AXUIElement, attribute: CFString) -> Bool? {
		guard let value = copyAttribute(element, attribute: attribute) else { return nil }
		if let boolValue = value as? Bool {
			return boolValue
		}
		if let number = value as? NSNumber {
			return number.boolValue
		}
		return nil
	}

	private func stringAttribute(_ element: AXUIElement, attribute: CFString) -> String? {
		copyAttribute(element, attribute: attribute) as? String
	}

	private func axElementArray(_ element: AXUIElement, attribute: CFString) -> [AXUIElement] {
		guard let value = copyAttribute(element, attribute: attribute) else { return [] }
		if let array = value as? [AXUIElement] {
			return array
		}
		if let anyArray = value as? [AnyObject] {
			return anyArray.compactMap(asAXElement)
		}
		return []
	}

	private func asAXElement(_ value: AnyObject) -> AXUIElement? {
		let cfValue = value as CFTypeRef
		guard CFGetTypeID(cfValue) == AXUIElementGetTypeID() else { return nil }
		return unsafeBitCast(cfValue, to: AXUIElement.self)
	}

	private func pointAttribute(_ element: AXUIElement, attribute: CFString) -> CGPoint? {
		guard let value = copyAttribute(element, attribute: attribute) else { return nil }
		let cfValue = value as CFTypeRef
		guard CFGetTypeID(cfValue) == AXValueGetTypeID() else { return nil }
		let axValue = unsafeBitCast(cfValue, to: AXValue.self)
		guard AXValueGetType(axValue) == .cgPoint else { return nil }
		var point = CGPoint.zero
		guard AXValueGetValue(axValue, .cgPoint, &point) else { return nil }
		return point
	}

	private func sizeAttribute(_ element: AXUIElement, attribute: CFString) -> CGSize? {
		guard let value = copyAttribute(element, attribute: attribute) else { return nil }
		let cfValue = value as CFTypeRef
		guard CFGetTypeID(cfValue) == AXValueGetTypeID() else { return nil }
		let axValue = unsafeBitCast(cfValue, to: AXValue.self)
		guard AXValueGetType(axValue) == .cgSize else { return nil }
		var size = CGSize.zero
		guard AXValueGetValue(axValue, .cgSize, &size) else { return nil }
		return size
	}

	private func frameForWindow(_ window: AXUIElement) -> CGRect {
		let origin = pointAttribute(window, attribute: kAXPositionAttribute as CFString) ?? .zero
		let size = sizeAttribute(window, attribute: kAXSizeAttribute as CFString) ?? .zero
		return CGRect(origin: origin, size: size)
	}

	private func cgWindowCandidates(pid: Int32) -> [CGWindowCandidate] {
		guard let entries = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] else {
			return []
		}

		var candidates: [CGWindowCandidate] = []
		for entry in entries {
			guard let ownerPid = (entry[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
				ownerPid == pid
			else {
				continue
			}
			let layer = (entry[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
			if layer != 0 { continue }
			guard let windowNumber = (entry[kCGWindowNumber as String] as? NSNumber)?.uint32Value else {
				continue
			}
			guard let boundsDict = entry[kCGWindowBounds as String] as? [String: Any],
				let bounds = CGRect(dictionaryRepresentation: boundsDict as CFDictionary)
			else {
				continue
			}

			let title = (entry[kCGWindowName as String] as? String) ?? ""
			let isOnscreen = (entry[kCGWindowIsOnscreen as String] as? NSNumber)?.boolValue ?? true
			candidates.append(CGWindowCandidate(windowId: windowNumber, title: title, bounds: bounds, isOnscreen: isOnscreen))
		}
		return candidates
	}

	private func bestCandidate(
		frame: CGRect,
		title: String,
		candidates: [CGWindowCandidate],
		usedIds: Set<UInt32>
	) -> CGWindowCandidate? {
		var best: (candidate: CGWindowCandidate, score: Double)?
		let normalizedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

		for candidate in candidates where !usedIds.contains(candidate.windowId) {
			var score = 0.0
			let candidateTitle = candidate.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
			if !normalizedTitle.isEmpty {
				if candidateTitle == normalizedTitle {
					score += 100
				} else if candidateTitle.contains(normalizedTitle) {
					score += 50
				}
			}

			let dx = abs(candidate.bounds.origin.x - frame.origin.x)
			let dy = abs(candidate.bounds.origin.y - frame.origin.y)
			let dw = abs(candidate.bounds.size.width - frame.size.width)
			let dh = abs(candidate.bounds.size.height - frame.size.height)
			let distance = Double(dx + dy + dw + dh)
			// An exact window id must identify this window, not merely the least-bad
			// one: a floating panel must never inherit a document window's id.
			let sameTitle = !normalizedTitle.isEmpty && candidateTitle == normalizedTitle
			if distance > 8 && !(sameTitle && distance <= 64) { continue }
			score -= distance / 20.0

			if let currentBest = best {
				if score > currentBest.score {
					best = (candidate, score)
				}
			} else {
				best = (candidate, score)
			}
		}

		return best?.candidate
	}

	private func displayScaleFactor(for frame: CGRect) -> Double {
		var displayCount: UInt32 = 0
		guard CGGetOnlineDisplayList(0, nil, &displayCount) == .success, displayCount > 0 else {
			return Double(NSScreen.main?.backingScaleFactor ?? 1.0)
		}

		var displays = Array(repeating: CGDirectDisplayID(), count: Int(displayCount))
		guard CGGetOnlineDisplayList(displayCount, &displays, &displayCount) == .success else {
			return Double(NSScreen.main?.backingScaleFactor ?? 1.0)
		}

		var chosenDisplay: CGDirectDisplayID?
		var chosenArea: CGFloat = -1
		for display in displays {
			let bounds = CGDisplayBounds(display)
			let overlap = bounds.intersection(frame)
			let area = overlap.isNull ? 0 : overlap.width * overlap.height
			if area > chosenArea {
				chosenArea = area
				chosenDisplay = display
			}
		}

		guard let display = chosenDisplay, let mode = CGDisplayCopyDisplayMode(display) else {
			return Double(NSScreen.main?.backingScaleFactor ?? 1.0)
		}

		let width = Double(mode.width)
		guard width > 0 else { return 1.0 }
		let scale = Double(mode.pixelWidth) / width
		return scale > 0 ? scale : 1.0
	}

	private func captureWindow(windowId: UInt32) throws -> [String: Any] {
		guard #available(macOS 14.0, *) else {
			throw BridgeFailure(message: "Window capture requires macOS 14+", code: "unsupported_os")
		}

		let semaphore = DispatchSemaphore(value: 0)
		let capturedImage = Box<CGImage?>(nil)
		let capturedError = Box<Error?>(nil)

		let task = Task {
			defer { semaphore.signal() }
			do {
				if Task.isCancelled {
					return
				}
				let shareable = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
				guard let window = shareable.windows.first(where: { $0.windowID == windowId }) else {
					throw BridgeFailure(message: "Window \(windowId) is not available for capture", code: "window_not_found")
				}

				let filter = SCContentFilter(desktopIndependentWindow: window)
				let config = SCStreamConfiguration()
				config.showsCursor = false
				if #available(macOS 14.0, *) {
					config.ignoreShadowsSingleWindow = true
				}

				let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
				capturedImage.value = image
			} catch {
				capturedError.value = error
			}
		}

		if semaphore.wait(timeout: .now() + .seconds(12)) == .timedOut {
			task.cancel()
			if let payload = try systemScreenshotWindow(windowId: windowId) {
				return payload
			}
			throw BridgeFailure(message: "Screenshot timed out while capturing window \(windowId)", code: "screenshot_timeout")
		}

		if let error = capturedError.value {
			if let payload = try systemScreenshotWindow(windowId: windowId) {
				return payload
			}
			if let failure = error as? BridgeFailure {
				throw failure
			}
			throw BridgeFailure(message: "Screenshot failed: \(error.localizedDescription)", code: "screenshot_failed")
		}

		guard let image = capturedImage.value else {
			if let payload = try systemScreenshotWindow(windowId: windowId) {
				return payload
			}
			throw BridgeFailure(message: "Screenshot failed", code: "screenshot_failed")
		}

		return try screenshotPayload(image: image, windowId: windowId)
	}

	private func screenshotPayload(image: CGImage, windowId: UInt32) throws -> [String: Any] {
		guard let pngData = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
			throw BridgeFailure(message: "Failed to encode screenshot as PNG", code: "encoding_failed")
		}

		let bounds = currentWindowBounds(windowId: windowId)
		let scale = bounds.map { displayScaleFactor(for: $0) } ?? 1.0

		return [
			"pngBase64": pngData.base64EncodedString(),
			"width": image.width,
			"height": image.height,
			"scaleFactor": scale,
		]
	}

	private func systemScreenshotWindow(windowId: UInt32) throws -> [String: Any]? {
		let tempUrl = FileManager.default.temporaryDirectory.appendingPathComponent("cowork-cu-\(UUID().uuidString).png")
		defer { try? FileManager.default.removeItem(at: tempUrl) }

		let process = Process()
		process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
		process.arguments = ["-x", "-l", String(windowId), tempUrl.path]
		try process.run()
		process.waitUntilExit()
		guard process.terminationStatus == 0 else { return nil }
		guard let data = try? Data(contentsOf: tempUrl), !data.isEmpty else { return nil }
		guard let imageRep = NSBitmapImageRep(data: data), let cgImage = imageRep.cgImage else { return nil }
		return try screenshotPayload(image: cgImage, windowId: windowId)
	}

	private func currentWindowBounds(windowId: UInt32) -> CGRect? {
		if #available(macOS 14.0, *), let scBounds = currentWindowBoundsViaScreenCaptureKit(windowId: windowId) {
			return scBounds
		}

		guard let descriptions = CGWindowListCreateDescriptionFromArray([NSNumber(value: windowId)] as CFArray) as? [[String: Any]],
			let first = descriptions.first,
			let boundsDict = first[kCGWindowBounds as String] as? [String: Any],
			let bounds = CGRect(dictionaryRepresentation: boundsDict as CFDictionary)
		else {
			return nil
		}
		return bounds
	}

	@available(macOS 14.0, *)
	private func currentWindowBoundsViaScreenCaptureKit(windowId: UInt32) -> CGRect? {
		let semaphore = DispatchSemaphore(value: 0)
		let output = Box<CGRect?>(nil)

		let task = Task {
			defer { semaphore.signal() }
			do {
				if Task.isCancelled {
					return
				}
				let shareable = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
				if let window = shareable.windows.first(where: { $0.windowID == windowId }) {
					output.value = window.frame
				}
			} catch {
				output.value = nil
			}
		}

		if semaphore.wait(timeout: .now() + .seconds(2)) == .timedOut {
			task.cancel()
			return nil
		}
		return output.value
	}

	private func mapWindowPoint(
		windowId: UInt32,
		x: Double,
		y: Double,
		captureWidth: Double,
		captureHeight: Double
	) throws -> CGPoint {
		guard let bounds = currentWindowBounds(windowId: windowId) else {
			throw BridgeFailure(message: "Target window is no longer available", code: "window_not_found")
		}

		let relX = min(max(x / captureWidth, 0), 1)
		let relY = min(max(y / captureHeight, 0), 1)
		let screenX = bounds.origin.x + bounds.size.width * relX
		let screenY = bounds.origin.y + bounds.size.height * relY
		return CGPoint(x: screenX, y: screenY)
	}

	private func modifierFlags(_ modifiers: [String]) throws -> CGEventFlags {
		var flags: CGEventFlags = []
		for modifier in modifiers {
			switch modifier.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
			case "command", "cmd":
				flags.insert(.maskCommand)
			case "control", "ctrl":
				flags.insert(.maskControl)
			case "option", "alt":
				flags.insert(.maskAlternate)
			case "shift":
				flags.insert(.maskShift)
			case "":
				continue
			default:
				throw BridgeFailure(message: "Unsupported modifier '\(modifier)'", code: "invalid_args")
			}
		}
		return flags
	}

	private func postEvent(_ event: CGEvent, pid: Int32) {
		event.postToPid(pid)
	}

	private func postMouseMove(to point: CGPoint, pid: Int32) throws {
		guard let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left) else {
			throw BridgeFailure(message: "Failed to create mouse move event", code: "input_failed")
		}
		postEvent(move, pid: pid)
	}

	private func postMouseClick(
		at point: CGPoint,
		pid: Int32,
		button: CGMouseButton,
		downType: CGEventType,
		upType: CGEventType,
		clickCount: Int
	) throws {
		try postMouseMove(to: point, pid: pid)
		for index in 0..<clickCount {
			guard let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: point, mouseButton: button),
				let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: point, mouseButton: button)
			else {
				throw BridgeFailure(message: "Failed to create mouse click event", code: "input_failed")
			}
			down.setIntegerValueField(.mouseEventClickState, value: Int64(index + 1))
			up.setIntegerValueField(.mouseEventClickState, value: Int64(index + 1))
			postEvent(down, pid: pid)
			usleep(12_000)
			postEvent(up, pid: pid)
			if index + 1 < clickCount {
				usleep(50_000)
			}
		}
	}

	private func postMouseDrag(through points: [CGPoint], pid: Int32) throws {
		guard points.count >= 2 else {
			throw BridgeFailure(message: "mouseDrag requires at least two points", code: "invalid_args")
		}
		let start = points[0]
		try postMouseMove(to: start, pid: pid)
		guard let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: start, mouseButton: .left) else {
			throw BridgeFailure(message: "Failed to create mouse down event", code: "input_failed")
		}
		postEvent(down, pid: pid)
		usleep(50_000)
		for point in points.dropFirst() {
			guard let drag = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: point, mouseButton: .left) else {
				throw BridgeFailure(message: "Failed to create mouse drag event", code: "input_failed")
			}
			postEvent(drag, pid: pid)
			usleep(10_000)
		}
		guard let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: points[points.count - 1], mouseButton: .left) else {
			throw BridgeFailure(message: "Failed to create mouse up event", code: "input_failed")
		}
		postEvent(up, pid: pid)
	}

	private func postScroll(at point: CGPoint, pid: Int32, scrollX: Int, scrollY: Int) throws {
		try postMouseMove(to: point, pid: pid)
		guard let scroll = CGEvent(
			scrollWheelEvent2Source: nil,
			units: .line,
			wheelCount: 2,
			wheel1: Int32(scrollY),
			wheel2: Int32(scrollX),
			wheel3: 0
		) else {
			throw BridgeFailure(message: "Failed to create scroll event", code: "input_failed")
		}
		postEvent(scroll, pid: pid)
	}

	private func postUnicodeText(_ text: String, pid: Int32) throws {
		for scalar in text.unicodeScalars {
			let char = String(scalar)
			guard let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true),
				let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
			else {
				throw BridgeFailure(message: "Failed to create unicode key event", code: "input_failed")
			}
			setUnicodeString(event: down, text: char)
			setUnicodeString(event: up, text: char)
			postEvent(down, pid: pid)
			usleep(8_000)
			postEvent(up, pid: pid)
		}
	}

	private func postKeyPress(pid: Int32, keyCode: Int?, keyText: String?, modifiers: [String]) throws {
		let flags = try modifierFlags(modifiers)
		if let keyCode {
			guard let down = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(keyCode), keyDown: true),
				let up = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(keyCode), keyDown: false)
			else {
				throw BridgeFailure(message: "Failed to create key press event", code: "input_failed")
			}
			down.flags = flags
			up.flags = flags
			postEvent(down, pid: pid)
			usleep(8_000)
			postEvent(up, pid: pid)
			return
		}

		guard let keyText, !keyText.isEmpty else {
			throw BridgeFailure(message: "keyPress requires keyCode or keyText", code: "invalid_args")
		}
		guard let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true),
			let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
		else {
			throw BridgeFailure(message: "Failed to create unicode key event", code: "input_failed")
		}
		down.flags = flags
		up.flags = flags
		setUnicodeString(event: down, text: keyText)
		setUnicodeString(event: up, text: keyText)
		postEvent(down, pid: pid)
		usleep(8_000)
		postEvent(up, pid: pid)
	}

	private func setUnicodeString(event: CGEvent, text: String) {
		var utf16 = Array(text.utf16)
		utf16.withUnsafeMutableBufferPointer { buffer in
			guard let base = buffer.baseAddress else { return }
			event.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: base)
		}
	}
}

// Strict local background control. This controller never activates, raises,
// focuses, warps the physical pointer, changes the pasteboard, or posts to HID.
final class BackgroundController {
    struct Snapshot {
        let session: String
        let pid: pid_t
        let processStart: Date?
        let windowId: UInt32
        let window: AXUIElement
        let frame: CGRect
        let created: Date
        let elements: [String: AXUIElement]
        let fingerprints: [String: String]
        // Recorded when observation began, for the live path's pre-dispatch checks.
        let observedAt: TimeInterval
        let focused: AXUIElement?
        let focusedValue: String?
        let observedFrontmost: Bool
        // Pointer position, move count and other-input count at observation (see actingInputBaseline).
        let observedPointer: CGPoint?
        let observedMoves: Int64
        let observedActing: Int64
    }
    private var snapshots: [String: Snapshot] = [:]
    private let capture: (UInt32) throws -> [String: Any]
    init(capture: @escaping (UInt32) throws -> [String: Any]) { self.capture = capture }

    private func fail(_ message: String, _ code: String = "background_unavailable") -> BridgeFailure {
        BridgeFailure(message: message, code: code)
    }
    private func attr(_ e: AXUIElement, _ name: String) -> AnyObject? {
        var v: AnyObject?
        return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
    }
    private func text(_ e: AXUIElement, _ name: String) -> String { (attr(e, name) as? String) ?? "" }
    private func children(_ e: AXUIElement, _ name: String = "AXChildren") -> [AXUIElement] {
        (attr(e, name) as? [AXUIElement]) ?? []
    }
    private func frame(_ e: AXUIElement) -> CGRect? {
        guard let p = attr(e, "AXPosition"), let s = attr(e, "AXSize"),
              CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
        var pt = CGPoint.zero, size = CGSize.zero
        guard AXValueGetValue(unsafeBitCast(p, to: AXValue.self), .cgPoint, &pt),
              AXValueGetValue(unsafeBitCast(s, to: AXValue.self), .cgSize, &size) else { return nil }
        return CGRect(origin: pt, size: size)
    }
    private func sameFrame(_ a: CGRect, _ b: CGRect) -> Bool {
        abs(a.minX-b.minX)<1 && abs(a.minY-b.minY)<1 && abs(a.width-b.width)<1 && abs(a.height-b.height)<1
    }
    /// Whether `e` is `root` or inside it (date fields focus their month part, for example).
    private func isSelfOrDescendant(_ e: AXUIElement, of root: AXUIElement) -> Bool {
        var current:AXUIElement?=e
        for _ in 0..<8 {
            guard let c=current else { return false }
            if CFEqual(c,root) { return true }
            if let p=attr(c,"AXParent"),CFGetTypeID(p)==AXUIElementGetTypeID() { current=unsafeBitCast(p,to:AXUIElement.self) } else { current=nil }
        }
        return false
    }
    /// A focusable text-like field inside a web area, which can be typed into instead.
    private func webKeyboardTextField(_ e: AXUIElement) -> Bool {
        guard ["AXTextField","AXTextArea","AXDateField","AXComboBox","AXSearchField"].contains(text(e,"AXRole")) else { return false }
        var settable=DarwinBoolean(false)
        guard AXUIElementIsAttributeSettable(e,"AXFocused" as CFString,&settable) == .success,settable.boolValue else { return false }
        var ancestor:AXUIElement?=e
        for _ in 0..<64 {
            guard let current=ancestor else { break }
            if text(current,"AXRole") == "AXWebArea" { return true }
            if let p=attr(current,"AXParent"),CFGetTypeID(p)==AXUIElementGetTypeID() { ancestor=unsafeBitCast(p,to:AXUIElement.self) } else { ancestor=nil }
        }
        return false
    }
    /// The key that presses a page control from the keyboard, for controls inside a web
    /// area whose keyboard focus can be set; nil for everything else.
    private func webKeyboardPressKey(_ e: AXUIElement,_ role: String) -> CGKeyCode? {
        let keys:[String:CGKeyCode]=["AXButton":49,"AXCheckBox":49,"AXRadioButton":49,"AXLink":36]
        guard let key=keys[role] else { return nil }
        var settable=DarwinBoolean(false)
        guard AXUIElementIsAttributeSettable(e,"AXFocused" as CFString,&settable) == .success,settable.boolValue else { return nil }
        var ancestor:AXUIElement?=e
        for _ in 0..<64 {
            guard let current=ancestor else { break }
            if text(current,"AXRole") == "AXWebArea" { return key }
            if let p=attr(current,"AXParent"),CFGetTypeID(p)==AXUIElementGetTypeID() { ancestor=unsafeBitCast(p,to:AXUIElement.self) } else { ancestor=nil }
        }
        return nil
    }
    private func actions(_ e: AXUIElement) -> [String] {
        var names: CFArray?
        guard AXUIElementCopyActionNames(e, &names) == .success else { return [] }
        return (names as? [String]) ?? []
    }
    private func secure(_ e: AXUIElement) -> Bool {
        text(e,"AXRole") == "AXSecureTextField" || text(e,"AXSubrole") == "AXSecureTextField"
    }
    private func value(_ e: AXUIElement) -> String? {
        guard !secure(e), let v=attr(e,"AXValue") else { return nil }
        if let s=v as? String { return String(s.prefix(10000)) }
        if let n=v as? NSNumber { return n.stringValue }
        return nil
    }
    private func fingerprint(_ e: AXUIElement) -> String {
        [text(e,"AXRole"),text(e,"AXSubrole"),text(e,"AXTitle"),text(e,"AXDescription"),text(e,"AXIdentifier"),value(e) ?? ""].joined(separator:"\u{1f}")
    }
    private func requireSession() throws {
        guard AXIsProcessTrusted() else { throw fail("Accessibility permission is required", "permission_required") }
        guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
              (session[kCGSessionOnConsoleKey as String] as? Bool) == true,
              (session["CGSSessionScreenIsLocked"] as? Bool) != true else {
            throw fail("Unlock the local Mac before background app control", "session_unavailable")
        }
    }
    private func target(_ pid: pid_t, _ windowId: UInt32) throws -> (AXUIElement, CGRect) {
        guard let rows=CGWindowListCopyWindowInfo(.optionIncludingWindow, windowId) as? [[String:Any]],
              let row=rows.first(where:{($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == windowId}),
              (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
              let raw=row[kCGWindowBounds as String] as? [String:Any],
              let bounds=CGRect(dictionaryRepresentation:raw as CFDictionary) else {
            throw fail("The exact window is no longer owned by the selected app", "stale_target")
        }
        let appElement=AXUIElementCreateApplication(pid)
        let (status,windows)=axWindowInventory(appElement)
        guard status == .success,!windows.isEmpty else {
            throw fail("Accessibility has not supplied the existing window's identity (AX error \(status.rawValue))", "ax_inventory_unavailable")
        }
        let numbered=windows.filter { w in
            guard let n=attr(w,"AXWindowNumber") as? NSNumber else { return false }
            return n.uint32Value == windowId
        }
        let sameFrameWindows=windows.filter { w in
            guard attr(w,"AXWindowNumber") == nil, let f=frame(w) else { return false }
            return sameFrame(f,bounds)
        }
        // Browsers such as Chrome title the window server's window "Page" and the
        // Accessibility window "Page - Google Chrome", so a lone frame match is enough;
        // among several, the title must equal or start with the window server's title.
        let title=(row[kCGWindowName as String] as? String) ?? ""
        let matches: [AXUIElement]
        if !numbered.isEmpty { matches=numbered }
        else if sameFrameWindows.count == 1 { matches=sameFrameWindows }
        else {
            matches=sameFrameWindows.filter { w in
                let axTitle=text(w,"AXTitle")
                return title.isEmpty || axTitle == title || axTitle.hasPrefix(title + " ")
            }
        }
        guard matches.count == 1 else { throw fail("Window identity is ambiguous or unavailable", "stale_target") }
        guard (attr(matches[0],"AXMinimized") as? Bool) != true else {
            throw fail("Minimized windows are not qualified for background control; no unminimize fallback")
        }
        return (matches[0],bounds)
    }
    // Live-session foreground allowance. This is a deliberate, narrowly scoped policy
    // change used only by the live-session path: while the user talks to the target
    // app instead of typing into it, that app is usually frontmost, and refusing with
    // user_conflict would make the session useless. The exception applies only when the
    // request carries `liveIdleMs`, the hardware has been idle at least that long and no
    // mouse button or modifier is held. Every live request is also refused before dispatch
    // when input since its observation could have reached the target, or the window or
    // the focused control changed (see ensureLiveReady). On a frontmost target, hardware
    // input or a held button or modifier after dispatch begins makes the outcome unknown.
    // Requests without `liveIdleMs` (every non-live caller) behave exactly as before.
    private func liveIdleSeconds(_ r: [String:Any]) throws -> TimeInterval? {
        guard let raw=r["liveIdleMs"] else { return nil }
        guard let n=raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite,
              n.doubleValue == n.doubleValue.rounded(), n.doubleValue >= 300, n.doubleValue <= 5000 else {
            throw fail("liveIdleMs must be an integer from 300 to 5000", "invalid_args")
        }
        return n.doubleValue/1000
    }
    /// Seconds since the last hardware keyboard, pointer or scroll event.
    private func hidIdleSeconds() -> TimeInterval {
        CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!)
    }
    /// Hardware input that does something: keys, modifiers, buttons, drags, scrolls, system-defined
    /// events (media keys, extra mouse buttons) and rotate, pinch and swipe gestures. Left out:
    /// bare moves, raw trackpad touch frames (gesture, begin and end gesture), which come with
    /// ordinary pointing, and pen hover. Types 32 and up can't be asked for: macOS answers them
    /// with the count for all input. A type macOS never reports simply never counts.
    private static let actingInputTypes:[CGEventType]=[.keyDown,.keyUp,.flagsChanged,.leftMouseDown,.leftMouseUp,
        .rightMouseDown,.rightMouseUp,.otherMouseDown,.otherMouseUp,.leftMouseDragged,.rightMouseDragged,
        .otherMouseDragged,.scrollWheel]+[14,18,30,31].compactMap { CGEventType(rawValue:$0) }
    /// Live actions that post no pointer events. Every other action, an unknown one included,
    /// counts every hardware event as input, pointer moves too.
    private static let nonPointerLiveActions:Set<String>=["press","increment","decrement","confirm","set_value","keypress","type_text"]
    /// The live idle gate's clock. For an action that posts no pointer events, moving the pointer
    /// alone doesn't hold it back. Moves still count between observation and dispatch (see
    /// ensureLiveReady), where hover could change what a press or key acts on.
    private func liveInputIdleSeconds(pointerAction:Bool) -> TimeInterval {
        if pointerAction { return hidIdleSeconds() }
        return BackgroundController.actingInputTypes.map {
            CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0)
        }.min() ?? 0
    }
    private func pointerMoveCount() -> Int64 {
        Int64(CGEventSource.counterForEventType(.hidSystemState, eventType:.mouseMoved))
    }
    /// A running count of acting input (actingInputTypes), to compare against later.
    private func actingInputBaseline() -> Int64 {
        BackgroundController.actingInputTypes.reduce(0) { $0+Int64(CGEventSource.counterForEventType(.hidSystemState, eventType:$1)) }
    }
    private func actingInputSince(_ baseline: Int64) -> Bool { actingInputBaseline() > baseline }
    /// A held mouse button or modifier produces no new events, so it looks idle; check it directly.
    /// Caps Lock, Fn and keypad flags are not held keys and are ignored.
    private func heldInput() -> Bool {
        let held:CGEventFlags=[.maskShift,.maskControl,.maskAlternate,.maskCommand]
        return NSEvent.pressedMouseButtons != 0 || !CGEventSource.flagsState(.hidSystemState).intersection(held).isEmpty
    }
    /// The window's current WindowServer bounds in points, or nil when it no longer belongs to `pid`.
    private func windowBounds(_ pid: pid_t, _ windowId: UInt32) -> CGRect? {
        guard let rows=CGWindowListCopyWindowInfo(.optionIncludingWindow, windowId) as? [[String:Any]],
              let row=rows.first(where:{($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == windowId}),
              (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
              let raw=row[kCGWindowBounds as String] as? [String:Any] else { return nil }
        return CGRect(dictionaryRepresentation:raw as CFDictionary)
    }
    /// The live path's pre-dispatch rule (see ensureLiveReady), kept free of system calls.
    /// `foreground`: the target is frontmost now or was when observed, so any hardware input may
    /// have reached it. A background target only receives pointer input (scroll, hover, clicks)
    /// while the pointer is over its window, so input elsewhere does not invalidate its snapshot.
    /// `pointerMoved`: the pointer moved since observation where it could change hover in the
    /// target (already qualified by the caller, so reachability doesn't apply to it).
    static func liveRefusal(foreground: Bool, inputSinceObserve: Bool, pointerMoved: Bool = false, held: Bool, pointerOverWindow: Bool,
                            frameChanged: Bool, focusChanged: Bool) -> (code: String, reason: String, message: String)? {
        let reachable=foreground || pointerOverWindow
        if frameChanged {
            return ("stale_snapshot", "window_changed", "The window moved or resized since this observation. Observe again before acting")
        }
        if inputSinceObserve && reachable {
            return ("stale_snapshot", "user_input_since_observe", "You used the keyboard or pointer on this app after the observation. Observe again before acting")
        }
        if pointerMoved {
            return ("stale_snapshot", "pointer_moved", "The pointer moved over this app after the observation. Observe again before acting")
        }
        if held && reachable {
            return ("user_conflict", "held_input", "A mouse button or modifier key is held. Background control waits until you let go")
        }
        if focusChanged {
            return ("stale_snapshot", "focus_changed", "The focused control or its contents changed since this observation. Observe again before acting")
        }
        return nil
    }
    private func focusedElement(_ pid: pid_t) -> AXUIElement? {
        guard let f=attr(AXUIElementCreateApplication(pid),"AXFocusedUIElement"),CFGetTypeID(f)==AXUIElementGetTypeID() else { return nil }
        return unsafeBitCast(f,to:AXUIElement.self)
    }
    private func inputOverlap() -> BridgeFailure {
        BridgeFailure(message: "Your input arrived while a live action was being dispatched. Outcome unknown; inspect, never replay", code: "outcome_unknown", reason: "user_input_overlap")
    }
    private func context() -> [String:Any] {
        let p=CGEvent(source:nil)?.location ?? .zero
        return ["frontmostPid":Int(liveFrontmostApplication()?.processIdentifier ?? 0),
                "pointer":["x":p.x,"y":p.y],
                "physicalMouseEvents":Int(CGEventSource.counterForEventType(.hidSystemState,eventType:.mouseMoved))]
    }
    /// `liveSince` is set only on the live foreground path: the uptime at which dispatch began.
    /// `inputSince` says whether input since a time could have met the action (default: any event).
    private func finish(_ before: [String:Any], _ pid: pid_t, _ dispatched: Bool, _ liveSince: TimeInterval? = nil, inputSince: ((TimeInterval) -> Bool)? = nil) throws -> [String:Any] {
        let after=context()
        if (after["frontmostPid"] as? Int) == Int(pid), (before["frontmostPid"] as? Int) != Int(pid) {
            throw fail("Target became foreground. Outcome unknown; stop and inspect, never replay or restore user focus", "outcome_unknown")
        }
        // A physical user movement is allowed. Never restore an old pointer position.
        if NSDictionary(dictionary:before["pointer"] as? [String:Any] ?? [:]) != NSDictionary(dictionary:after["pointer"] as? [String:Any] ?? [:]),
           (before["physicalMouseEvents"] as? Int) == (after["physicalMouseEvents"] as? Int) {
            throw fail("Pointer changed without a physical movement. Outcome unknown; stop and inspect", dispatched ? "outcome_unknown" : "background_interference")
        }
        // The target was frontmost: hardware input after dispatch began, or a held button or modifier,
        // may have interleaved with ours.
        if let liveSince, (inputSince?(liveSince) ?? (hidIdleSeconds() < ProcessInfo.processInfo.systemUptime-liveSince)) || heldInput() { throw inputOverlap() }
        var result:[String:Any] = ["before":before,"after":after,"globalInput":false,"clipboardUsed":false,
                "frontmostUnchanged":(before["frontmostPid"] as? Int)==(after["frontmostPid"] as? Int),
                "pointerUnchanged":NSDictionary(dictionary:before["pointer"] as? [String:Any] ?? [:]) == NSDictionary(dictionary:after["pointer"] as? [String:Any] ?? [:])]
        if liveSince != nil { result["liveForeground"]=true }
        return result
    }
    func handle(_ r: [String:Any]) throws -> [String:Any] {
        let action=r["action"] as? String ?? ""
        let session=r["session"] as? String ?? ""
        guard !session.isEmpty else { throw fail("Host-owned session is required", "invalid_args") }
        let liveIdle=try liveIdleSeconds(r)
        try requireSession()
        if action == "launch" { return try launch(r) }
        if action.hasPrefix("pointer_") { return try TakeoverInput.shared.handle(r, action: action, liveIdle: liveIdle) }
        guard let pid=(r["pid"] as? NSNumber)?.int32Value, pid>0,
              let wid=(r["windowId"] as? NSNumber)?.uint32Value, wid>0 else { throw fail("Exact pid and windowId required", "invalid_args") }
        if action == "observe" { return try observe(session,pid,wid,r["screenshot"] as? Bool ?? true) }
        return try act(r,session,pid,wid,liveIdle)
    }
    private func launch(_ r:[String:Any]) throws -> [String:Any] {
        guard let bundle=r["bundleId"] as? String,
              let url=NSWorkspace.shared.urlForApplication(withBundleIdentifier:bundle) else { throw fail("Installed app bundle not found", "app_not_found") }
        let before=context()
        let config=NSWorkspace.OpenConfiguration();config.activates=false;config.addsToRecentItems=false
        config.createsNewApplicationInstance=false;config.hidesOthers=false
        var app:NSRunningApplication?, error:Error?, done=false
        let callback:(NSRunningApplication?,Error?)->Void = { a,e in app=a;error=e;done=true }
        if let document=r["documentPath"] as? String {
            NSWorkspace.shared.open([URL(fileURLWithPath:document)],withApplicationAt:url,configuration:config,completionHandler:callback)
        } else { NSWorkspace.shared.openApplication(at:url,configuration:config,completionHandler:callback) }
        let deadline=Date().addingTimeInterval(15)
        while !done && Date()<deadline { RunLoop.current.run(until:Date().addingTimeInterval(0.02)) }
        guard done, let launched=app else { throw fail(error?.localizedDescription ?? "Launch reply unavailable; observe the app before retrying", "outcome_unknown") }
        let guardResult=try finish(before,launched.processIdentifier,true)
        return ["pid":Int(launched.processIdentifier),"bundleId":bundle,"background":true,"preservation":guardResult]
    }
    private func observe(_ session:String,_ pid:pid_t,_ wid:UInt32,_ screenshot:Bool) throws -> [String:Any] {
        let observedAt=ProcessInfo.processInfo.systemUptime,focused=focusedElement(pid),focusedValue=focused.flatMap { value($0) }
        let observedActing=actingInputBaseline(),observedMoves=pointerMoveCount(),observedPointer=CGEvent(source:nil)?.location
        let observedFrontmost=liveFrontmostApplication()?.processIdentifier == pid
        let (window,bounds)=try target(pid,wid)
        guard let app=NSRunningApplication(processIdentifier:pid) else { throw fail("App exited", "stale_target") }
        let snapshotId=UUID().uuidString
        var refs:[String:AXUIElement]=[:], fingerprints:[String:String]=[:], rows:[[String:Any]]=[], bytes=0, truncated=false
        func walk(_ e:AXUIElement,_ parent:String?,_ depth:Int) {
            guard depth<=14, rows.count<250 else { truncated=true;return }
            let token=UUID().uuidString
            let isSecure=secure(e)
            var row:[String:Any] = ["token":token,"role":text(e,"AXRole"),"title":String(text(e,"AXTitle").prefix(512)),"description":String(text(e,"AXDescription").prefix(512)),"identifier":String(text(e,"AXIdentifier").prefix(512)),"enabled":(attr(e,"AXEnabled") as? Bool) ?? true,"secure":isSecure]
            if let parent { row["parent"]=parent }
            if let focused, CFEqual(e,focused) { row["focused"]=true }
            if let f=frame(e) { row["frame"]=["x":f.minX,"y":f.minY,"w":f.width,"h":f.height] }
            var settable=DarwinBoolean(false)
            row["canSetValue"] = !isSecure && AXUIElementIsAttributeSettable(e,"AXValue" as CFString,&settable) == .success && settable.boolValue
            if !isSecure {
                row["actions"]=actions(e)
                if let v=value(e) { row["value"]=v }
            }
            let cost=(try? JSONSerialization.data(withJSONObject:row).count) ?? 50000
            guard bytes+cost<=50000 else { truncated=true;return }
            bytes+=cost
            if !isSecure { refs[token]=e;fingerprints[token]=fingerprint(e) }
            rows.append(row)
            if !isSecure { for child in children(e) { walk(child,token,depth+1) } }
        }
        walk(window,nil,0)
        snapshots=snapshots.filter { Date().timeIntervalSince($0.value.created)<60 && !($0.value.session==session && $0.value.pid==pid && $0.value.windowId==wid) }
        if snapshots.count>=32 { snapshots.removeAll() }
        snapshots[snapshotId]=Snapshot(session:session,pid:pid,processStart:app.launchDate,windowId:wid,window:window,frame:bounds,created:Date(),elements:refs,fingerprints:fingerprints,observedAt:observedAt,focused:focused,focusedValue:focusedValue,observedFrontmost:observedFrontmost,observedPointer:observedPointer,observedMoves:observedMoves,observedActing:observedActing)
        var result:[String:Any] = ["snapshotId":snapshotId,"expiresInMs":60000,"pid":Int(pid),"bundleId":app.bundleIdentifier ?? "","windowId":Int(wid),"windowTitle":text(window,"AXTitle"),"elements":rows,"truncated":truncated,"background":true]
        if screenshot { result["capture"]=try capture(wid) }
        return result
    }
    private func act(_ r:[String:Any],_ session:String,_ pid:pid_t,_ wid:UInt32,_ liveIdle:TimeInterval?) throws -> [String:Any] {
        guard let id=r["snapshotId"] as? String,let s=snapshots[id],s.session==session,s.pid==pid,s.windowId==wid,
              Date().timeIntervalSince(s.created)<60,NSRunningApplication(processIdentifier:pid)?.launchDate==s.processStart else {
            throw fail("Snapshot expired, consumed, replaced, or belongs to a different target/session", "stale_snapshot")
        }
        let (window,bounds)=try target(pid,wid)
        guard CFEqual(window,s.window),sameFrame(bounds,s.frame) else { throw fail("Window changed since observation", "stale_snapshot") }
        // Taken before the idle check, so input between the check and dispatch counts as overlap.
        let dispatchStart=ProcessInfo.processInfo.systemUptime
        let actionName=r["action"] as? String ?? ""
        let pointerAction = !BackgroundController.nonPointerLiveActions.contains(actionName)
        let dispatchActing=actingInputBaseline()
        let liveIdleNow={ self.liveInputIdleSeconds(pointerAction:pointerAction) }
        // Input during dispatch that could have met the action. A bare move can't change an
        // Accessibility action or posted keys once they are sent, so only pointer actions count it.
        let inputDuringDispatch={ (since:TimeInterval) -> Bool in
            pointerAction ? self.hidIdleSeconds() < ProcessInfo.processInfo.systemUptime-since : self.actingInputSince(dispatchActing)
        }
        var liveForeground=false
        if liveFrontmostApplication()?.processIdentifier == pid {
            // Only the live-session allowance (see liveIdleSeconds) lets a frontmost target through,
            // and never while a mouse button or modifier key is held.
            guard let liveIdle, liveIdleNow() >= liveIdle, !heldInput() else {
                throw fail("You are using the target app. Background control pauses instead of sharing your typing", "user_conflict")
            }
            liveForeground=true
        }
        let liveSince:TimeInterval?=liveForeground ? dispatchStart : nil
        // Live path only (any request with liveIdleMs), immediately before the first event or AX call.
        // Nothing is dispatched yet, so each refusal is safe to retry after a fresh observation.
        // The rule (liveRefusal), in order:
        // - A background target that became frontmost: user_conflict.
        // - The window moved, resized or went away since observation: stale_snapshot (window_changed).
        // - Hardware input since observation: stale_snapshot (user_input_since_observe) when the
        //   target is frontmost now or was when observed, since that input may have focused, scrolled
        //   or typed into what was observed. For a background target only when the pointer is now
        //   over its window, since input elsewhere cannot reach it. A pointer move counts for every
        //   action but set_value, also when the pointer was over the window at observation.
        // - A held mouse button or modifier: user_conflict (held_input), under the same condition.
        // - The app's focused control or its value changed: stale_snapshot (focus_changed), in every
        //   case. This also catches input without hardware events, such as dictation, Voice Control
        //   or text inserted through Accessibility.
        // An unknown pointer position or window frame counts as over the window or changed.
        func ensureLiveReady() throws {
            guard liveIdle != nil else { return }
            guard liveForeground || liveFrontmostApplication()?.processIdentifier != pid else {
                throw fail("You are using the target app. Background control pauses instead of sharing your typing", "user_conflict")
            }
            let frameNow=windowBounds(pid,wid),pointer=CGEvent(source:nil)?.location
            let focusedNow=focusedElement(pid)
            var sameFocus=focusedNow == nil && s.focused == nil
            if let a=focusedNow,let b=s.focused { sameFocus=CFEqual(a,b) }
            let foreground=liveForeground || s.observedFrontmost
            // Hover can change what a press or key acts on (a highlighted row or menu item, a
            // floating control, a shortcut that acts on the hovered item), so a move since
            // observation means look again: anywhere while the target is or was in front, else
            // when the pointer is over the window now or was then. A value set names its element
            // and checks the value it replaces, so it is the one action moves can't redirect.
            let overObserved=s.observedPointer.map { s.frame.contains($0) } ?? true
            let overNow=frameNow.map { f in pointer.map { f.contains($0) } ?? true } ?? true
            let moved=actionName != "set_value" && pointerMoveCount() > s.observedMoves && (foreground || overNow || overObserved)
            let refusal=BackgroundController.liveRefusal(
                foreground:foreground,
                inputSinceObserve:pointerAction ? hidIdleSeconds() < ProcessInfo.processInfo.systemUptime-s.observedAt : actingInputSince(s.observedActing),
                pointerMoved:moved,
                held:heldInput(),
                pointerOverWindow:overNow,
                frameChanged:frameNow.map { !sameFrame($0,s.frame) } ?? true,
                focusChanged:!sameFocus || focusedNow.flatMap({ value($0) }) != s.focusedValue)
            if let refusal { throw BridgeFailure(message: refusal.message, code: refusal.code, reason: refusal.reason) }
        }
        try ensureLiveReady()
        // Background path: the target must stay in the background while input is posted.
        // Live foreground path: the target is already frontmost, so stop at any hardware input instead.
        func ensureUndisturbed(_ message:String) throws {
            if let liveSince {
                guard !inputDuringDispatch(liveSince),!heldInput() else { throw inputOverlap() }
            } else {
                guard liveFrontmostApplication()?.processIdentifier != pid else { throw fail(message, "outcome_unknown") }
            }
        }
        // Live keys go to the app's focused control, so a focus change mid-typing (focus that
        // follows the pointer, a window raised by the person) would send the rest elsewhere.
        // Checked every few keys and after typed text, one Accessibility call each. Text that moves
        // focus itself (a tab, a code field that advances) also ends here, as outcome_unknown.
        func ensureSameFocus() throws {
            guard liveIdle != nil else { return }
            let focusedNow=focusedElement(pid)
            var sameFocus=focusedNow == nil && s.focused == nil
            if let a=focusedNow,let b=s.focused { sameFocus=CFEqual(a,b) }
            guard sameFocus else { throw fail("The focused control changed while typing. Outcome unknown; inspect, never replay", "outcome_unknown") }
        }
        let before=context(),action=r["action"] as? String ?? ""
        let semantic:[String:String] = ["press":"AXPress","increment":"AXIncrement","decrement":"AXDecrement","confirm":"AXConfirm"]
        if action == "set_value" || semantic[action] != nil {
            guard let token=r["token"] as? String,let e=s.elements[token],fingerprint(e)==s.fingerprints[token],!secure(e) else { throw fail("Element changed or is secure", "stale_element") }
            var owner:pid_t=0;AXUIElementGetPid(e,&owner)
            guard owner==pid,(attr(e,"AXEnabled") as? Bool) != false else { throw fail("Element disabled or belongs to another process", "stale_element") }
            // Reject detached elements and controls moved to a different sheet/window.
            var ancestor:AXUIElement?=e,belongs=false
            for _ in 0..<32 {
                guard let current=ancestor else { break }
                if CFEqual(current,window) { belongs=true;break }
                if let p=attr(current,"AXParent"),CFGetTypeID(p)==AXUIElementGetTypeID() { ancestor=unsafeBitCast(p,to:AXUIElement.self) } else { ancestor=nil }
            }
            guard belongs else { throw fail("Element is no longer in the observed window", "stale_element") }
            if action == "set_value" {
                guard let expected=r["expectedValue"] as? String,let replacement=r["value"] as? String,replacement.utf16.count<=10000,value(e)==expected else { throw fail("Value changed since inspection or replacement invalid", "value_conflict") }
                var settable=DarwinBoolean(false)
                guard AXUIElementIsAttributeSettable(e,"AXValue" as CFString,&settable) == .success,settable.boolValue else { throw fail("AX value is not writable") }
                snapshots.removeValue(forKey:id)
                try ensureLiveReady()
                guard AXUIElementSetAttributeValue(e,"AXValue" as CFString,replacement as CFTypeRef) == .success else { throw fail("Set value was dispatched but not acknowledged; inspect before any further action", "outcome_unknown") }
                var route="ax_value"
                if value(e) != replacement,!replacement.isEmpty,webKeyboardTextField(e) {
                    // Some page fields (dates, custom inputs) acknowledge AXValue and keep their
                    // old value. Type the text instead: focus the field, confirm the focus landed,
                    // select its text, then type it, all posted to this process only.
                    let app=AXUIElementCreateApplication(pid)
                    guard let f=attr(app,"AXFocusedWindow"),CFEqual(f,window),
                          let source=CGEventSource(stateID:.privateState),
                          AXUIElementSetAttributeValue(e,"AXFocused" as CFString,kCFBooleanTrue) == .success else { throw fail("The field did not take the text; nothing else was done", "value_not_kept") }
                    var focusedNow=false
                    for _ in 0..<10 {
                        if let now=focusedElement(pid),isSelfOrDescendant(now,of:e) { focusedNow=true;break }
                        usleep(20000)
                    }
                    guard focusedNow else { throw fail("The field did not take the text or keyboard focus; nothing else was done", "value_not_kept") }
                    func post(_ code:CGKeyCode,_ flags:CGEventFlags,_ chunk:String) throws {
                        try ensureUndisturbed("Target became active mid-action")
                        guard let down=CGEvent(keyboardEventSource:source,virtualKey:code,keyDown:true),let up=CGEvent(keyboardEventSource:source,virtualKey:code,keyDown:false) else { throw fail("Input creation failed after dispatch began", "outcome_unknown") }
                        down.flags=flags;up.flags=flags
                        if !chunk.isEmpty { let units=Array(chunk.utf16);units.withUnsafeBufferPointer { buf in if let base=buf.baseAddress { down.keyboardSetUnicodeString(stringLength:buf.count,unicodeString:base);up.keyboardSetUnicodeString(stringLength:buf.count,unicodeString:base) } } }
                        down.setIntegerValueField(.eventTargetUnixProcessID,value:Int64(pid));up.setIntegerValueField(.eventTargetUnixProcessID,value:Int64(pid))
                        down.postToPid(pid);up.postToPid(pid)
                    }
                    try post(0,.maskCommand,"")
                    for chunk in replacement.unicodeScalars.map({String($0)}) { try post(0,[],chunk) }
                    route="keyboard_typed"
                }
                let guardResult=try finish(before,pid,true,liveSince,inputSince:inputDuringDispatch)
                return ["action":action,"dispatch":"acknowledged","route":route,"effect":"unverified","valueReadbackMatches":value(e)==replacement,"valueNow":String((value(e) ?? "").prefix(200)),"preservation":guardResult,"note":"AX echo is not domain proof; inspect the fresh screenshot and application outcome."]
            }
            let name=semantic[action]!
            let role=text(e,"AXRole")
            if action == "press",!actions(e).contains(name),!role.contains("Menu"),let key=webKeyboardPressKey(e,role) {
                // Browsers expose page controls without AXPress until a screen reader turns on
                // their full accessibility tree. Such a control still takes keyboard focus, so it
                // is pressed the way a keyboard user would: focus it, confirm the focus landed,
                // then Space (Return for links) to this process only.
                let app=AXUIElementCreateApplication(pid)
                guard let f=attr(app,"AXFocusedWindow"),CFEqual(f,window) else { throw fail("Keyboard target is not the app's existing focused window; no focus fallback") }
                guard let source=CGEventSource(stateID:.privateState) else { throw fail("Private input source unavailable") }
                snapshots.removeValue(forKey:id)
                try ensureLiveReady()
                guard AXUIElementSetAttributeValue(e,"AXFocused" as CFString,kCFBooleanTrue) == .success else { throw fail("This control has no qualified background semantic action") }
                var focusedNow=false
                for _ in 0..<10 {
                    if let now=focusedElement(pid),CFEqual(now,e) { focusedNow=true;break }
                    usleep(20000)
                }
                guard focusedNow else { throw fail("The control did not take keyboard focus; nothing was pressed") }
                try ensureUndisturbed("Target became active mid-action")
                guard let down=CGEvent(keyboardEventSource:source,virtualKey:key,keyDown:true),let up=CGEvent(keyboardEventSource:source,virtualKey:key,keyDown:false) else { throw fail("Input creation failed after focus moved", "outcome_unknown") }
                down.flags=[];up.flags=[]
                down.setIntegerValueField(.eventTargetUnixProcessID,value:Int64(pid));up.setIntegerValueField(.eventTargetUnixProcessID,value:Int64(pid))
                down.postToPid(pid);up.postToPid(pid)
                return ["action":action,"dispatch":"acknowledged","route":"keyboard_focus","effect":"unverified","preservation":try finish(before,pid,true,liveSince,inputSince:inputDuringDispatch),"note":"Take a fresh observation and verify the requested application outcome. Never infer success from dispatch alone."]
            }
            guard actions(e).contains(name),!role.contains("Menu") else { throw fail("This control has no qualified background semantic action") }
            snapshots.removeValue(forKey:id)
            try ensureLiveReady()
            guard AXUIElementPerformAction(e,name as CFString) == .success else { throw fail("Action dispatched without confirmation; inspect, do not replay", "outcome_unknown") }
        } else if action == "keypress" || action == "type_text" {
            let app=AXUIElementCreateApplication(pid)
            guard let f=attr(app,"AXFocusedWindow"),CFEqual(f,window) else { throw fail("Keyboard target is not the app's existing focused window; no focus fallback") }
            if let focused=attr(app,"AXFocusedUIElement"),CFGetTypeID(focused)==AXUIElementGetTypeID(),secure(unsafeBitCast(focused,to:AXUIElement.self)) {
                throw fail("Secure text entry is not available to background automation", "secure_input")
            }
            guard let source=CGEventSource(stateID:.privateState) else { throw fail("Private input source unavailable") }
            var flags:CGEventFlags=[]
            for mod in r["modifiers"] as? [String] ?? [] {
                switch mod { case "command":flags.insert(.maskCommand);case "shift":flags.insert(.maskShift);case "control":flags.insert(.maskControl);case "option":flags.insert(.maskAlternate);default:throw fail("Unknown modifier", "invalid_args") }
            }
            let code=(r["keyCode"] as? NSNumber)?.uint16Value ?? 0
            let input=r["text"] as? String ?? ""
            guard input.utf16.count<=2000,action != "type_text" || !input.isEmpty else { throw fail("Invalid text", "invalid_args") }
            // Global shortcuts are forbidden even though delivery is process-local.
            if flags.contains(.maskCommand) && [7,8,9,12,48,49].contains(Int(code)) { throw fail("Clipboard/global/quit shortcut is blocked; use direct text input", "unsupported_shortcut") }
            snapshots.removeValue(forKey:id)
            try ensureLiveReady()
            let chunks=action == "type_text" ? input.unicodeScalars.map{String($0)} : [input]
            for (index,chunk) in chunks.enumerated() {
                try ensureUndisturbed("Target became active mid-action")
                if index % 8 == 0 { try ensureSameFocus() }
                guard let down=CGEvent(keyboardEventSource:source,virtualKey:code,keyDown:true),let up=CGEvent(keyboardEventSource:source,virtualKey:code,keyDown:false) else { throw fail("Input creation failed after dispatch began", "outcome_unknown") }
                down.flags=flags;up.flags=flags
                if !chunk.isEmpty { let units=Array(chunk.utf16);units.withUnsafeBufferPointer { buf in if let base=buf.baseAddress { down.keyboardSetUnicodeString(stringLength:buf.count,unicodeString:base);up.keyboardSetUnicodeString(stringLength:buf.count,unicodeString:base) } } }
                down.setIntegerValueField(.eventTargetUnixProcessID,value:Int64(pid));up.setIntegerValueField(.eventTargetUnixProcessID,value:Int64(pid))
                down.postToPid(pid);up.postToPid(pid)
            }
            // Not after a single key: Tab, Return or Escape move focus by design.
            if action == "type_text" { try ensureSameFocus() }
        } else if ["click","double_click","scroll","drag"].contains(action) {
            func point(_ obj:[String:Any]) throws -> CGPoint {
                guard let x=obj["x"] as? Double,let y=obj["y"] as? Double,x.isFinite,y.isFinite,x>=0,y>=0,x<bounds.width,y<bounds.height else { throw fail("Coordinates must be inside the observed window in points", "invalid_args") }
                return CGPoint(x:bounds.minX+x,y:bounds.minY+y)
            }
            guard let source=CGEventSource(stateID:.privateState) else { throw fail("Private input source unavailable") }
            func stamp(_ e:CGEvent) {
                e.flags=[]
                e.setIntegerValueField(.eventTargetUnixProcessID,value:Int64(pid))
                e.setIntegerValueField(.mouseEventWindowUnderMousePointer,value:Int64(wid))
                e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent,value:Int64(wid))
            }
            func post(_ e:CGEvent) throws {
                try ensureUndisturbed("User entered the target app during input")
                stamp(e)
                e.postToPid(pid)
            }
            if action == "scroll" {
                let p=try point(r)
                guard let dx=r["scrollX"] as? Int,let dy=r["scrollY"] as? Int,abs(dx)<=1000,abs(dy)<=1000,
                      let event=CGEvent(scrollWheelEvent2Source:source,units:.line,wheelCount:2,wheel1:Int32(dy),wheel2:Int32(dx),wheel3:0) else { throw fail("Invalid scroll", "invalid_args") }
                event.location=p;snapshots.removeValue(forKey:id);try ensureLiveReady();try post(event)
            } else {
                let points: [CGPoint]
                if action == "drag" {
                    guard let path=r["path"] as? [[String:Any]],path.count>=2,path.count<=100 else { throw fail("Invalid drag path", "invalid_args") }
                    points=try path.map{try point($0)}
                } else { points=[try point(r)] }
                let right=r["button"] as? String == "right"
                let button:CGMouseButton=right ? .right : .left
                let down:CGEventType=right ? .rightMouseDown : .leftMouseDown
                let up:CGEventType=right ? .rightMouseUp : .leftMouseUp
                let clicks=action == "double_click" ? 2 : 1
                snapshots.removeValue(forKey:id)
                try ensureLiveReady()
                for click in 1...clicks {
                    guard let start=CGEvent(mouseEventSource:source,mouseType:down,mouseCursorPosition:points[0],mouseButton:button),
                          let end=CGEvent(mouseEventSource:source,mouseType:up,mouseCursorPosition:points.last!,mouseButton:button) else { throw fail("Mouse creation failed", "outcome_unknown") }
                    start.setIntegerValueField(.mouseEventClickState,value:Int64(click));end.setIntegerValueField(.mouseEventClickState,value:Int64(click))
                    try post(start)
                    do {
                        if action == "drag" { for p in points.dropFirst() {
                            guard let drag=CGEvent(mouseEventSource:source,mouseType:.leftMouseDragged,mouseCursorPosition:p,mouseButton:.left) else { throw fail("Drag creation failed", "outcome_unknown") }
                            try post(drag);usleep(8000)
                        } }
                        try post(end)
                    } catch { stamp(end);end.postToPid(pid);throw error }
                }
            }
        } else { throw fail("Unsupported background action; use semantic controls or another qualified route", "background_unavailable") }
        return ["action":action,"dispatch":"acknowledged","effect":"unverified","preservation":try finish(before,pid,true,liveSince,inputSince:inputDuringDispatch),"note":"Take a fresh observation and verify the requested application outcome. Never infer success from dispatch alone."]
    }
}

// `--live-watch` runs a separate watch process (see LiveWatch); without it the RPC loop runs as before.
if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "--live-watch" {
	runLiveWatch(Array(CommandLine.arguments.dropFirst(2)))
}

let bridge = Bridge()
bridge.run()

/// AXWindows omits windows outside the current Space, while the app still
/// reports them through AXMainWindow/AXFocusedWindow/AXChildren. Read-only; the
/// caller still matches each element to an exact WindowServer window.
func axWindowInventory(_ app: AXUIElement) -> (AXError, [AXUIElement]) {
	var raw: CFTypeRef?
	let status = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &raw)
	var windows = status == .success ? ((raw as? [AXUIElement]) ?? []) : []
	if status != .success || !windows.isEmpty { return (status, windows) }
	var extra: [AXUIElement] = []
	for name in [kAXMainWindowAttribute, kAXFocusedWindowAttribute] {
		var value: CFTypeRef?
		if AXUIElementCopyAttributeValue(app, name as CFString, &value) == .success, let value,
		   CFGetTypeID(value) == AXUIElementGetTypeID() {
			extra.append(value as! AXUIElement)
		}
	}
	var children: CFTypeRef?
	if AXUIElementCopyAttributeValue(app, kAXChildrenAttribute as CFString, &children) == .success {
		for child in (children as? [AXUIElement]) ?? [] {
			var role: CFTypeRef?
			if AXUIElementCopyAttributeValue(child, kAXRoleAttribute as CFString, &role) == .success,
			   (role as? String) == (kAXWindowRole as String) { extra.append(child) }
		}
	}
	for element in extra where !windows.contains(where: { CFEqual($0, element) }) { windows.append(element) }
	return (status, windows)
}

/// NSWorkspace updates frontmostApplication only when this process's run loop
/// handles activation notifications. The helper blocks on stdin between
/// commands, so drain pending notifications first; otherwise the value stays at
/// whatever was frontmost the last time the run loop spun (e.g. during launch).
func liveFrontmostApplication() -> NSRunningApplication? {
	for _ in 0..<3 { RunLoop.current.run(mode: .default, before: Date()) }
	return NSWorkspace.shared.frontmostApplication
}

// MARK: - Live takeover input
//
// Live-session takeover: a deliberate, opt-in policy change. Background control posts
// events to one process and leaves the person's pointer alone; some apps (browser page
// content, canvases, drags) ignore that. After the person allows it for one live session,
// the controller sends `pointer_*` actions that post real input through the HID event tap:
// the cursor moves and the app in front receives it. Every event carries the session's
// `inputTag` in eventSourceUserData, so the person's own input is told apart. Any person
// input since the action began stops it before the next event (a held button is always
// released), and nothing starts until the person has been still for `liveIdleMs`.
// Requests need `liveIdleMs`, a takeover grant id and an input tag; no other caller sends them.

/// Watches the person's input through a listen-only event tap, ignoring CoWork's tagged events.
final class PersonInputWatcher {
    static let shared = PersonInputWatcher()
    private let lock = NSLock()
    private var tag: Int64 = 0
    private var lastPersonInput: TimeInterval = 0
    private var started = false
    private(set) var keysWatched = false
    private var keyBaseline: Int64 = 0
    private var ownKeyDowns: Int64 = 0
    private var tap: CFMachPort?

    func setTag(_ value: Int64) { lock.lock(); tag = value; lock.unlock() }

    /// Starts the tap once. Mouse events need only Accessibility; keys may need Input
    /// Monitoring, and without it key input is read from system counters instead.
    func start() throws {
        lock.lock(); let already = started; lock.unlock()
        if already { return }
        let mouse: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp,
            .otherMouseDown, .otherMouseUp, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .scrollWheel]
        let keys: [CGEventType] = [.keyDown, .flagsChanged]
        func mask(_ types: [CGEventType]) -> CGEventMask { types.reduce(0) { $0 | (CGEventMask(1) << $1.rawValue) } }
        let ready = DispatchSemaphore(value: 0)
        var created: CFMachPort?, withKeys = false
        let thread = Thread { [weak self] in
            guard let self else { ready.signal(); return }
            let info = Unmanaged.passUnretained(self).toOpaque()
            let callback: CGEventTapCallBack = { _, type, event, info in
                guard let info else { return Unmanaged.passUnretained(event) }
                let watcher = Unmanaged<PersonInputWatcher>.fromOpaque(info).takeUnretainedValue()
                watcher.observe(type: type, event: event)
                return Unmanaged.passUnretained(event)
            }
            created = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
                                        eventsOfInterest: mask(mouse + keys), callback: callback, userInfo: info)
            withKeys = created != nil
            if created == nil {
                created = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
                                            eventsOfInterest: mask(mouse), callback: callback, userInfo: info)
            }
            if let tap = created {
                let source = CFMachPortCreateRunLoopSource(nil, tap, 0)
                CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
                CGEvent.tapEnable(tap: tap, enable: true)
            }
            ready.signal()
            if created != nil { CFRunLoopRun() }
        }
        thread.name = "cowork-person-input"
        thread.start()
        ready.wait()
        guard let tap = created else {
            throw BridgeFailure(message: "Accessibility permission is required to tell your input from CoWork's", code: "permission_required")
        }
        lock.lock()
        self.tap = tap
        started = true
        keysWatched = withKeys
        keyBaseline = Int64(CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown))
        // Until the tap has seen anything, the system's idle clock stands in.
        lastPersonInput = ProcessInfo.processInfo.systemUptime - CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!)
        lock.unlock()
    }

    private func observe(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            lock.lock(); let tap = self.tap; lock.unlock()
            if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
            return
        }
        let mark = event.getIntegerValueField(.eventSourceUserData)
        lock.lock()
        if tag == 0 || mark != tag { lastPersonInput = ProcessInfo.processInfo.systemUptime }
        lock.unlock()
    }

    /// Counts a key CoWork posted, for the counter fallback when keys aren't watched.
    func postedKeyDown() { lock.lock(); ownKeyDowns += 1; lock.unlock() }

    /// The uptime of the person's latest input.
    func lastInput() -> TimeInterval {
        lock.lock(); defer { lock.unlock() }
        if !keysWatched {
            let keysNow = Int64(CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown))
            if keysNow - keyBaseline - ownKeyDowns > 0 {
                lastPersonInput = ProcessInfo.processInfo.systemUptime
                keyBaseline = keysNow; ownKeyDowns = 0
            }
        }
        return lastPersonInput
    }
    func inputSince(_ uptime: TimeInterval) -> Bool { lastInput() > uptime }
    func idleSeconds() -> TimeInterval { ProcessInfo.processInfo.systemUptime - lastInput() }
}

final class TakeoverInput {
    static let shared = TakeoverInput()
    private static let hostBundles: Set<String> = ["com.cowork-os.app", "com.cowork-os.app.dev", "com.github.Electron"]
    private let watcher = PersonInputWatcher.shared

    private func fail(_ message: String, _ code: String = "background_unavailable", _ reason: String? = nil) -> BridgeFailure {
        BridgeFailure(message: message, code: code, reason: reason)
    }

    func handle(_ r: [String: Any], action: String, liveIdle: TimeInterval?) throws -> [String: Any] {
        guard let liveIdle else { throw fail("Takeover input is only for live sessions", "invalid_args") }
        guard let grant = r["takeoverGrant"] as? String, grant.range(of: "^[A-Za-z0-9-]{16,64}$", options: .regularExpression) != nil else {
            throw fail("Takeover input needs the session's grant", "takeover_not_granted")
        }
        guard let tagNumber = r["inputTag"] as? NSNumber, CFGetTypeID(tagNumber) != CFBooleanGetTypeID(),
              tagNumber.int64Value > 0, tagNumber.doubleValue == Double(tagNumber.int64Value) else {
            throw fail("Takeover input needs the session's input tag", "invalid_args")
        }
        let tag = tagNumber.int64Value
        // Every point must land on a window of the session's own app: dialogs, the Dock, other
        // apps and CoWork's own windows on top refuse the action.
        guard let targetNumber = r["targetPid"] as? NSNumber, CFGetTypeID(targetNumber) != CFBooleanGetTypeID(),
              targetNumber.int32Value > 0, targetNumber.doubleValue == Double(targetNumber.int32Value) else {
            throw fail("Takeover input needs the session's app", "invalid_args")
        }
        let targetPid = targetNumber.int32Value
        // CoWork's own click-through overlays (ring, agent cursor) don't cover a point.
        let passThrough = Set((r["passThroughWindowIds"] as? [NSNumber] ?? []).prefix(8).map { $0.intValue })
        // Exact ids, or families ending in "." matched by prefix; case is ignored.
        let refusedIds = (r["refusedBundleIds"] as? [String] ?? []).prefix(256).map { $0.lowercased() }
        func isRefused(_ bundle: String) -> Bool {
            let id = bundle.lowercased()
            return TakeoverInput.hostBundles.contains(bundle) || refusedIds.contains { $0.hasSuffix(".") ? id.hasPrefix($0) : id == $0 }
        }
        try watcher.start()
        watcher.setTag(tag)
        // Nothing starts until the person has been still long enough and holds nothing down.
        guard watcher.idleSeconds() >= liveIdle, !heldInput() else {
            throw fail("You're using the computer, so nothing was done", "stale_snapshot", "person_input")
        }
        let start = ProcessInfo.processInfo.systemUptime
        let pointerBefore = CGEvent(source: nil)?.location ?? .zero
        var sent = 0
        guard let source = CGEventSource(stateID: .combinedSessionState) else { throw fail("Input source unavailable") }
        func stamp(_ e: CGEvent) { e.setIntegerValueField(.eventSourceUserData, value: tag) }
        func ensureStill() throws {
            if watcher.inputSince(start) {
                // Part way through, the person has taken over on purpose: the state is theirs
                // to see, not an unknown outcome. The caller looks again before anything else.
                throw fail(sent == 0 ? "You used the computer, so nothing was done" : "You used the computer, so CoWork stopped part way. Look again before going on",
                           sent == 0 ? "stale_snapshot" : "interrupted", "person_input")
            }
        }
        func post(_ e: CGEvent) throws { try ensureStill(); stamp(e); e.post(tap: .cghidEventTap); sent += 1 }
        func point(_ obj: [String: Any]) throws -> CGPoint {
            guard let x = obj["x"] as? Double, let y = obj["y"] as? Double, x.isFinite, y.isFinite else { throw fail("Screen point required", "invalid_args") }
            let p = CGPoint(x: x, y: y)
            guard NSScreen.screens.contains(where: { screenRect($0).contains(p) }) else { throw fail("That point is off every screen", "invalid_args") }
            guard let top = topWindowOwner(at: p, passThrough: passThrough), top.pid == targetPid else {
                throw fail("Something else is over that point, so nothing was done", "stale_snapshot", "covered")
            }
            if isRefused(top.bundle) { throw fail("CoWork doesn't act in that app", "refused_target") }
            return p
        }
        func flags(_ list: Any?) throws -> CGEventFlags {
            var f: CGEventFlags = []
            for m in list as? [String] ?? [] {
                switch m { case "command": f.insert(.maskCommand); case "shift": f.insert(.maskShift); case "control": f.insert(.maskControl); case "option": f.insert(.maskAlternate); default: throw fail("Unknown modifier", "invalid_args") }
            }
            return f
        }
        func frontmostAllowed() throws {
            let front = liveFrontmostApplication()
            guard front?.processIdentifier == targetPid else { throw fail("The session's app isn't in front, so nothing was typed", "stale_snapshot", "covered") }
            if isRefused(front?.bundleIdentifier ?? "") { throw fail("CoWork doesn't type into that app", "refused_target") }
        }
        func move(to p: CGPoint) throws {
            guard let e = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left) else { throw fail("Input creation failed", "outcome_unknown") }
            try post(e)
        }
        switch action {
        case "pointer_open_app":
            // Nothing opens if the person touched the mouse or keyboard since the idle check.
            if watcher.inputSince(start) { throw fail("You're using the computer, so nothing was done", "stale_snapshot", "person_input") }
            return try openApp(r, isRefused: isRefused)
        case "pointer_click":
            let p = try point(r)
            let right = r["button"] as? String == "right"
            let clicks = (r["double"] as? Bool) == true ? 2 : 1
            let f = try flags(r["modifiers"])
            try move(to: p); usleep(25_000)
            for click in 1...clicks {
                guard let down = CGEvent(mouseEventSource: source, mouseType: right ? .rightMouseDown : .leftMouseDown, mouseCursorPosition: p, mouseButton: right ? .right : .left),
                      let up = CGEvent(mouseEventSource: source, mouseType: right ? .rightMouseUp : .leftMouseUp, mouseCursorPosition: p, mouseButton: right ? .right : .left) else { throw fail("Input creation failed", "outcome_unknown") }
                down.flags = f; up.flags = f
                down.setIntegerValueField(.mouseEventClickState, value: Int64(click)); up.setIntegerValueField(.mouseEventClickState, value: Int64(click))
                try post(down); usleep(15_000)
                stamp(up); up.post(tap: .cghidEventTap); sent += 1
                if click < clicks { usleep(60_000) }
            }
        case "pointer_drag":
            guard let path = r["path"] as? [[String: Any]], path.count >= 2, path.count <= 400 else { throw fail("A drag needs 2 to 400 points", "invalid_args") }
            let points = try path.map { try point($0) }
            // Bounded well inside the host's 25 s reply timeout: at most 1500 moves (about 9 s).
            var total = 0
            for (a, b) in zip(points, points.dropFirst()) { total += max(1, Int((hypot(b.x - a.x, b.y - a.y) / 8).rounded(.up))) }
            guard total <= 1500 else { throw fail("That drag is too long; split it", "invalid_args") }
            try move(to: points[0]); usleep(25_000)
            guard let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: points[0], mouseButton: .left) else { throw fail("Input creation failed", "outcome_unknown") }
            try post(down)
            DragGuard.begin(at: points[0], tag: tag)
            defer { DragGuard.end() }
            var last = points[0]
            // The button is always released, even when the person takes over mid-drag.
            func release(at p: CGPoint) { if let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: p, mouseButton: .left) { stamp(up); up.post(tap: .cghidEventTap); sent += 1 } }
            do {
                for next in points.dropFirst() {
                    let steps = max(1, Int((hypot(next.x - last.x, next.y - last.y) / 8).rounded(.up)))
                    for i in 1...steps {
                        let t = CGFloat(i) / CGFloat(steps)
                        let p = CGPoint(x: last.x + (next.x - last.x) * t, y: last.y + (next.y - last.y) * t)
                        guard let drag = CGEvent(mouseEventSource: source, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left) else { throw fail("Input creation failed", "outcome_unknown") }
                        try post(drag); DragGuard.moved(to: p); usleep(6_000)
                    }
                    last = next
                }
            } catch { release(at: last); throw error }
            release(at: last)
        case "pointer_scroll":
            let p = try point(r)
            guard let dx = r["scrollX"] as? Int, let dy = r["scrollY"] as? Int, abs(dx) <= 1000, abs(dy) <= 1000,
                  let wheel = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2, wheel1: Int32(dy), wheel2: Int32(dx), wheel3: 0) else { throw fail("Invalid scroll", "invalid_args") }
            try move(to: p); usleep(20_000)
            wheel.location = p
            try post(wheel)
        case "pointer_key", "pointer_type":
            try frontmostAllowed()
            let f = try flags(r["modifiers"])
            let code = (r["keyCode"] as? NSNumber)?.uint16Value ?? 0
            let text = r["text"] as? String ?? ""
            guard text.utf16.count <= 2000, action == "pointer_key" || (!text.isEmpty && f.isEmpty && code == 0) else { throw fail("Invalid text", "invalid_args") }
            // Clipboard, quit, hide, minimize and global shortcuts stay blocked: through the HID
            // tap they would act on the whole system, not just the app.
            let command = f.contains(.maskCommand)
            if (command && [4, 7, 8, 9, 12, 46, 48, 49, 50].contains(Int(code))) ||
               (command && f.contains(.maskAlternate) && code == 53) ||
               (f.contains(.maskControl) && (123...126).contains(Int(code))) ||
               (f.contains(.maskControl) && command && code == 12) {
                throw fail("Clipboard/global/quit shortcut is blocked", "unsupported_shortcut")
            }
            let chunks = action == "pointer_type" ? text.unicodeScalars.map { String($0) } : [""]
            for chunk in chunks {
                guard let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true),
                      let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false) else { throw fail("Input creation failed", "outcome_unknown") }
                down.flags = f; up.flags = f
                if !chunk.isEmpty { let units = Array(chunk.utf16); units.withUnsafeBufferPointer { buf in if let base = buf.baseAddress { down.keyboardSetUnicodeString(stringLength: buf.count, unicodeString: base); up.keyboardSetUnicodeString(stringLength: buf.count, unicodeString: base) } } }
                try frontmostAllowed()
                try ensureStill()
                watcher.postedKeyDown()
                try post(down)
                stamp(up); up.post(tap: .cghidEventTap); sent += 1
                usleep(4_000)
            }
        default:
            throw fail("Unknown takeover action", "invalid_args")
        }
        let front = liveFrontmostApplication()
        return ["action": action, "dispatch": "acknowledged", "route": "pointer", "effect": "unverified", "events": sent,
                "pointerBefore": ["x": pointerBefore.x, "y": pointerBefore.y],
                "frontmostBundleId": front?.bundleIdentifier ?? "", "frontmostPid": Int(front?.processIdentifier ?? 0),
                "uptimeMs": TakeoverInput.uptimeMs(),
                "note": "Take a fresh observation and verify the requested outcome."]
    }

    /// System-wide app folders, searched before running apps' display names.
    private static let systemAppFolders = ["/System/Applications", "/System/Applications/Utilities",
                                           "/Applications", "/Applications/Utilities"]

    /// An app in a folder by its file name (case ignored); symlinked bundles are skipped.
    private func appInFolders(_ folders: [String], named wanted: String) -> (url: URL, bundle: String, name: String)? {
        let fm = FileManager.default
        for folder in folders {
            guard let items = try? fm.contentsOfDirectory(atPath: folder) else { continue }
            for item in items where item.lowercased() == wanted + ".app" {
                let url = URL(fileURLWithPath: folder).appendingPathComponent(item)
                if (try? fm.destinationOfSymbolicLink(atPath: url.path)) != nil { continue }
                guard let bundle = Bundle(url: url)?.bundleIdentifier else { continue }
                return (url, bundle, String(item.dropLast(4)))
            }
        }
        return nil
    }

    /// An installed app by name (case ignored): the system app folders first, then running
    /// apps by display name, then the person's own Applications folder.
    private func findApp(named name: String) -> (url: URL, bundle: String, name: String)? {
        let wanted = name.lowercased()
        if let found = appInFolders(TakeoverInput.systemAppFolders, named: wanted) { return found }
        for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular {
            guard let url = app.bundleURL, let bundle = app.bundleIdentifier else { continue }
            let file = url.deletingPathExtension().lastPathComponent.lowercased()
            if app.localizedName?.lowercased() == wanted || file == wanted { return (url, bundle, app.localizedName ?? name) }
        }
        return appInFolders([NSHomeDirectory() + "/Applications"], named: wanted)
    }

    /// Brings an app to the front (launching it if needed) and reports its front window.
    /// The person allowed CoWork their mouse and keyboard for the session, which covers
    /// changing the app in front; refused apps are never opened.
    private func openApp(_ r: [String: Any], isRefused: (String) -> Bool) throws -> [String: Any] {
        guard let raw = r["appName"] as? String else { throw fail("App name required", "invalid_args") }
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 80, !name.contains("/"), !name.contains(":") else { throw fail("Invalid app name", "invalid_args") }
        guard let found = findApp(named: name) else { throw fail("No app called \(name) is installed", "app_not_found") }
        if isRefused(found.bundle) { throw fail("CoWork doesn't work in that app", "refused_target") }
        let config = NSWorkspace.OpenConfiguration()
        config.activates = true; config.addsToRecentItems = false; config.createsNewApplicationInstance = false
        var app: NSRunningApplication?, error: Error?, done = false
        NSWorkspace.shared.openApplication(at: found.url, configuration: config) { a, e in app = a; error = e; done = true }
        // Inside the host's 25 s reply timeout: at most 12 s to open and 8 s for a window.
        var deadline = Date().addingTimeInterval(12)
        while !done && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.02)) }
        guard done, let opened = app else { throw fail(error?.localizedDescription ?? "The app didn't open", "outcome_unknown") }
        // The process that opened must be the bundle that was checked (not one swapped in).
        let openedBundle = opened.bundleIdentifier ?? ""
        if isRefused(openedBundle) { throw fail("CoWork doesn't work in that app", "refused_target") }
        guard openedBundle == found.bundle else { throw fail("A different app opened than the one checked", "refused_target") }
        let pid = opened.processIdentifier
        // Wait for it to be in front with a normal window on screen.
        var window: [String: Any]?
        deadline = Date().addingTimeInterval(8)
        while Date() < deadline {
            if liveFrontmostApplication()?.processIdentifier == pid, let w = frontWindow(of: pid) { window = w; break }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        var result: [String: Any] = ["action": "pointer_open_app", "route": "pointer", "pid": Int(pid),
                                     "bundleId": openedBundle, "appName": opened.localizedName ?? found.name,
                                     "frontmost": liveFrontmostApplication()?.processIdentifier == pid,
                                     "uptimeMs": TakeoverInput.uptimeMs()]
        if let window { result["windowId"] = window["id"]; result["windowTitle"] = window["title"] }
        return result
    }

    /// The topmost normal on-screen window of a process, if any.
    private func frontWindow(of pid: pid_t) -> [String: Any]? {
        guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        for row in rows {
            guard (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
                  (row[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
                  let id = (row[kCGWindowNumber as String] as? NSNumber)?.intValue,
                  let raw = row[kCGWindowBounds as String] as? [String: Any],
                  let b = CGRect(dictionaryRepresentation: raw as CFDictionary), b.width >= 80, b.height >= 60 else { continue }
            return ["id": id, "title": row[kCGWindowName as String] as? String ?? ""]
        }
        return nil
    }

    private func heldInput() -> Bool {
        let held: CGEventFlags = [.maskShift, .maskControl, .maskAlternate, .maskCommand]
        return NSEvent.pressedMouseButtons != 0 || !CGEventSource.flagsState(.hidSystemState).intersection(held).isEmpty
    }

    /// A screen in global top-left coordinates, as CGEvent locations use.
    private func screenRect(_ screen: NSScreen) -> CGRect {
        let mainHeight = NSScreen.screens.first?.frame.height ?? screen.frame.height
        let f = screen.frame
        return CGRect(x: f.minX, y: mainHeight - f.maxY, width: f.width, height: f.height)
    }

    /// The owner of the topmost visible window under a global point, at any layer: dialogs,
    /// panels, the Dock and CoWork's own windows count as covering the app beneath.
    private func topWindowOwner(at p: CGPoint, passThrough: Set<Int> = []) -> (pid: pid_t, bundle: String)? {
        guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        for row in rows {
            guard let raw = row[kCGWindowBounds as String] as? [String: Any],
                  let b = CGRect(dictionaryRepresentation: raw as CFDictionary), b.contains(p),
                  let pid = (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value else { continue }
            if let alpha = row[kCGWindowAlpha as String] as? NSNumber, alpha.doubleValue <= 0.01 { continue }
            let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? ""
            // Only CoWork's own overlay windows, by exact number, are looked through: owned by
            // the process that started this helper (CoWork's main process) and a CoWork bundle.
            if let number = (row[kCGWindowNumber as String] as? NSNumber)?.intValue, passThrough.contains(number),
               pid == getppid(), TakeoverInput.hostBundles.contains(bundle) { continue }
            return (pid, bundle)
        }
        return nil
    }

    /// The helper's uptime clock, in ms.
    static func uptimeMs() -> Double { ProcessInfo.processInfo.systemUptime * 1000 }
}

/// A drag in progress, so a helper stopped mid-drag (SIGTERM from the host) still releases the
/// person's mouse button before it exits.
enum DragGuard {
    private static let lock = NSLock()
    private static var state: (point: CGPoint, tag: Int64)?
    private static var source: DispatchSourceSignal?

    static func begin(at point: CGPoint, tag: Int64) {
        lock.lock(); state = (point, tag); lock.unlock()
        installOnce()
    }
    static func moved(to point: CGPoint) { lock.lock(); if let s = state { state = (point, s.tag) }; lock.unlock() }
    static func end() { lock.lock(); state = nil; lock.unlock() }

    private static func installOnce() {
        lock.lock(); defer { lock.unlock() }
        if source != nil { return }
        signal(SIGTERM, SIG_IGN)
        let s = DispatchSource.makeSignalSource(signal: SIGTERM, queue: DispatchQueue.global())
        s.setEventHandler {
            lock.lock(); let current = state; lock.unlock()
            if let current, let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: current.point, mouseButton: .left) {
                up.setIntegerValueField(.eventSourceUserData, value: current.tag)
                up.post(tap: .cghidEventTap)
            }
            exit(143)
        }
        s.resume()
        source = s
    }
}

// MARK: - Live window watch

/// Arguments of `bridge --live-watch --pid <pid> --window <windowId> --max-edge <px>
/// --min-interval-ms <ms> [--exclude-bundle <id>]... [--exclude-pid <pid>]... [--input-tag <n>]`.
/// Windows owned by an excluded bundle or process (the host's own) are never watched. Input
/// events carrying `--input-tag` (the live session's own takeover input) are not the person's.
struct LiveWatchArguments {
	static let maxEdgeRange = 64...2048
	static let minIntervalRange = 200...10_000
	static let maxExclusions = 16

	let pid: pid_t
	let windowId: CGWindowID
	let maxEdge: Int
	let minIntervalMs: Int
	let excludedBundles: Set<String>
	let excludedPids: Set<pid_t>
	let inputTag: Int64

	static func parse(_ arguments: [String]) -> LiveWatchArguments? {
		var values: [String: Int] = [:]
		var excludedBundles: Set<String> = []
		var excludedPids: Set<pid_t> = []
		var inputTag: Int64 = 0
		var index = 0
		while index < arguments.count {
			guard index + 1 < arguments.count else { return nil }
			let key = arguments[index]
			let value = arguments[index + 1]
			switch key {
			case "--pid", "--window", "--max-edge", "--min-interval-ms":
				guard values[key] == nil, let number = Int(value) else { return nil }
				values[key] = number
			case "--exclude-bundle":
				guard excludedBundles.count < maxExclusions,
					value.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$", options: .regularExpression) != nil
				else { return nil }
				excludedBundles.insert(value)
			case "--exclude-pid":
				guard excludedPids.count < maxExclusions, let number = Int32(value), number > 0 else { return nil }
				excludedPids.insert(number)
			case "--input-tag":
				guard inputTag == 0, let number = Int64(value), number > 0 else { return nil }
				inputTag = number
			default:
				return nil
			}
			index += 2
		}
		guard let pid = values["--pid"], pid > 0, pid <= Int(Int32.max),
			let window = values["--window"], window > 0, window <= Int(UInt32.max),
			let maxEdge = values["--max-edge"], maxEdgeRange.contains(maxEdge),
			let interval = values["--min-interval-ms"], minIntervalRange.contains(interval)
		else { return nil }
		return LiveWatchArguments(
			pid: pid_t(pid), windowId: CGWindowID(window), maxEdge: maxEdge, minIntervalMs: interval,
			excludedBundles: excludedBundles, excludedPids: excludedPids, inputTag: inputTag)
	}

	/// An integer JSON value inside `range`; booleans and fractions are refused.
	static func integer(_ raw: Any?, in range: ClosedRange<Int>) -> Int? {
		guard let number = raw as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
			number.doubleValue.isFinite, number.doubleValue == number.doubleValue.rounded(),
			number.doubleValue >= Double(range.lowerBound), number.doubleValue <= Double(range.upperBound)
		else { return nil }
		return number.intValue
	}
}

/// Writes the watch's stdout lines from one thread. Control lines (activity, escape,
/// errors) keep their order and never give way to frames. At most one frame waits behind
/// them and a newer frame replaces it, so a slow reader loses intermediate frames but
/// always receives the latest one. All state is guarded by `condition`.
final class LiveWatchOutput: @unchecked Sendable {
	private static let maxQueuedLines = 1024
	private let condition = NSCondition()
	private var lines: [Data] = []
	private var frame: Data?
	private var writing = false
	private var closed = false

	init() {
		let thread = Thread { [unowned self] in self.drain() }
		thread.name = "live-watch.stdout"
		thread.start()
	}

	static func encode(_ payload: [String: Any]) -> Data? {
		guard JSONSerialization.isValidJSONObject(payload),
			var data = try? JSONSerialization.data(withJSONObject: payload, options: [.withoutEscapingSlashes])
		else { return nil }
		data.append(0x0A)
		return data
	}

	/// A droppable line (user activity) is skipped only when the queue is already full.
	func send(_ payload: [String: Any], droppable: Bool = false) {
		guard let data = LiveWatchOutput.encode(payload) else { return }
		condition.lock()
		defer { condition.unlock() }
		guard !closed, !(droppable && lines.count >= LiveWatchOutput.maxQueuedLines) else { return }
		lines.append(data)
		condition.broadcast()
	}

	func sendFrame(_ payload: [String: Any]) {
		guard let data = LiveWatchOutput.encode(payload) else { return }
		condition.lock()
		defer { condition.unlock() }
		guard !closed else { return }
		frame = data
		condition.broadcast()
	}

	/// Flushes queued control lines (never a waiting frame) for up to a second, then exits.
	func finish(exitCode: Int32) -> Never {
		condition.lock()
		closed = true
		frame = nil
		let deadline = Date().addingTimeInterval(1)
		while (writing || !lines.isEmpty) && condition.wait(until: deadline) {}
		condition.unlock()
		exit(exitCode)
	}

	private func drain() {
		while true {
			condition.lock()
			while lines.isEmpty && frame == nil { condition.wait() }
			let next: Data
			if lines.isEmpty {
				next = frame!
				frame = nil
			} else {
				next = lines.removeFirst()
			}
			writing = true
			condition.unlock()
			let delivered = LiveWatchOutput.write(next)
			condition.lock()
			writing = false
			condition.broadcast()
			condition.unlock()
			// The reader is gone; nobody is watching.
			if !delivered { exit(0) }
		}
	}

	private static func write(_ data: Data) -> Bool {
		data.withUnsafeBytes { raw -> Bool in
			guard var pointer = raw.baseAddress else { return true }
			var remaining = raw.count
			while remaining > 0 {
				let written = Darwin.write(STDOUT_FILENO, pointer, remaining)
				if written < 0 {
					if errno == EINTR { continue }
					return false
				}
				remaining -= written
				pointer = pointer.advanced(by: written)
			}
			return true
		}
	}
}

/// Watches exactly one window of another app, as its own process beside the RPC helper.
///
/// - Frames: a ScreenCaptureKit stream of that window alone (desktop-independent window
///   filter, never a display, never the host's own windows, no cursor). Only frames whose
///   status is `.complete` are sent, so an unchanged window sends nothing. Frames are JPEG
///   in memory and written only to stdout, never to disk.
/// - Input: global monitors report that a key was pressed or the pointer was used, only
///   while the watched app is frontmost and with coarse timestamps. Key identities,
///   characters and modifiers are never reported; Escape (key code 53) alone raises a
///   dedicated flag, from any app, so the user can always interrupt.
///
/// Threading: mutable state is touched only on the main thread; frames are encoded on
/// `frameQueue` and written by `LiveWatchOutput`.
@available(macOS 14.0, *)
final class LiveWatch: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
	private static let activityIntervalMs = 200
	private static let activityResolutionMs = 500
	/// Frame bytes per second the host has to take in; frames beyond it wait or are replaced.
	private static let frameBytesPerSecond = 2.0 * 1024 * 1024
	private static let maxJpegBytes = 2 * 1024 * 1024
	private static let escapeKeyCode: UInt16 = 53

	private let pid: pid_t
	private let windowId: CGWindowID
	private let excludedBundles: Set<String>
	private let excludedPids: Set<pid_t>
	/// The session's takeover input tag (0: none); tagged events are CoWork's, not the person's.
	private let inputTag: Int64
	private let output = LiveWatchOutput()
	private let frameQueue = DispatchQueue(label: "live-watch.frames")
	// Frame-queue state: the byte budget and the newest frame waiting for it.
	private var frameTokens = LiveWatch.frameBytesPerSecond
	private var tokensRefilledAt = ProcessInfo.processInfo.systemUptime
	private var deferredFrame: (jpeg: Data, width: Int, height: Int, ts: Int, requested: Bool)?
	private var deferredScheduled = false
	// The last frame sent: the stream repeats unchanged pictures for a while after it starts,
	// and an identical picture of a window that hasn't moved is not sent again.
	private var lastSentJpeg: Data?
	private var lastSentBounds: CGRect?
	// Main-thread state.
	private var maxEdge: Int
	private var minIntervalMs: Int
	private var stream: SCStream?
	private var filter: SCContentFilter?
	private var configuration = SCStreamConfiguration()
	private var windowSize = CGSize.zero
	private var missedWindowChecks = 0
	private var monitors: [Any] = []
	private var lastActivityMs: [String: Int] = [:]
	private var keyframePending = false
	private var stopping = false

	init(_ arguments: LiveWatchArguments) {
		pid = arguments.pid
		windowId = arguments.windowId
		excludedBundles = arguments.excludedBundles
		excludedPids = arguments.excludedPids
		inputTag = arguments.inputTag
		maxEdge = arguments.maxEdge
		minIntervalMs = arguments.minIntervalMs
		super.init()
	}

	func run() -> Never {
		let app = NSApplication.shared
		// No Dock icon or menu bar, and the process can never be activated.
		app.setActivationPolicy(.prohibited)
		// Checked without prompting; the host decides whether and how to ask.
		guard CGPreflightScreenCaptureAccess() else {
			fail("permission_required", "Screen Recording permission is required to watch the window")
		}
		readCommands()
		let pid = self.pid, windowId = self.windowId
		Task {
			do {
				// Only a window on screen right now can be watched.
				let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
				let window = content.windows.first(where: { $0.windowID == windowId && $0.isOnScreen })
				nonisolated(unsafe) let found = window
				DispatchQueue.main.async { self.begin(found, pid: pid) }
			} catch {
				DispatchQueue.main.async { self.fail("capture_unavailable", LiveWatch.describe(error)) }
			}
		}
		app.run()
		exit(0)
	}

	private static func nowMs() -> Int {
		Int((Date().timeIntervalSince1970 * 1000).rounded())
	}

	private static func describe(_ error: Error) -> String {
		String(error.localizedDescription.prefix(300))
	}

	private func begin(_ window: SCWindow?, pid: pid_t) {
		guard let window else {
			if currentBounds() != nil {
				fail("window_not_on_screen", "The window must be visible on screen when the watch starts")
			}
			fail("window_not_found", "The window is not available for capture")
		}
		let owner = window.owningApplication
		guard owner?.processID == pid else { fail("window_mismatch", "The window does not belong to the selected app") }
		// Never the host's own windows: excluded processes and bundles, plus this process's parent.
		let ownerBundle = owner?.bundleIdentifier ?? NSRunningApplication(processIdentifier: pid)?.bundleIdentifier
		let hostBundle = NSRunningApplication(processIdentifier: getppid())?.bundleIdentifier
		let excludedBundle = ownerBundle.map { excludedBundles.contains($0) || $0 == hostBundle } ?? false
		guard pid != getppid(), pid != getpid(), !excludedPids.contains(pid), !excludedBundle else {
			fail("window_not_allowed", "The host's own windows are never watched")
		}
		guard let bounds = currentBounds() else { windowGone() }
		let filter = SCContentFilter(desktopIndependentWindow: window)
		let configuration = makeConfiguration(size: bounds.size, scale: CGFloat(filter.pointPixelScale))
		let stream = SCStream(filter: filter, configuration: configuration, delegate: self)
		do {
			try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: frameQueue)
		} catch {
			fail("capture_failed", LiveWatch.describe(error))
		}
		self.filter = filter
		self.configuration = configuration
		self.stream = stream
		windowSize = bounds.size
		let monitoring = installInputMonitors()
		output.send(["type": "ready"])
		output.send([
			"type": "input_watch",
			"available": monitoring.keyboard && monitoring.pointer,
			"keyboard": monitoring.keyboard,
			"pointer": monitoring.pointer,
		])
		stream.startCapture { error in
			guard let error else { return }
			DispatchQueue.main.async { self.fail("capture_failed", LiveWatch.describe(error)) }
		}
		Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.checkWindow() }
	}

	/// Pixel size of the window scaled so its long edge is at most `maxEdge`; never upscaled.
	private func makeConfiguration(size: CGSize, scale: CGFloat) -> SCStreamConfiguration {
		let pixelWidth = max(1, size.width * max(scale, 1))
		let pixelHeight = max(1, size.height * max(scale, 1))
		let factor = min(1, CGFloat(maxEdge) / max(pixelWidth, pixelHeight))
		let config = SCStreamConfiguration()
		config.width = max(2, Int((pixelWidth * factor).rounded()))
		config.height = max(2, Int((pixelHeight * factor).rounded()))
		config.minimumFrameInterval = CMTime(value: CMTimeValue(minIntervalMs), timescale: 1000)
		config.showsCursor = false
		config.capturesAudio = false
		config.pixelFormat = kCVPixelFormatType_32BGRA
		config.colorSpaceName = CGColorSpace.sRGB
		config.queueDepth = 3
		config.scalesToFit = true
		config.preservesAspectRatio = true
		config.ignoreShadowsSingleWindow = true
		return config
	}

	private func currentBounds() -> CGRect? {
		guard let rows = CGWindowListCopyWindowInfo(.optionIncludingWindow, windowId) as? [[String: Any]],
			let row = rows.first(where: { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == windowId }),
			(row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
			let raw = row[kCGWindowBounds as String] as? [String: Any],
			let bounds = CGRect(dictionaryRepresentation: raw as CFDictionary)
		else { return nil }
		return bounds
	}

	private func checkWindow() {
		guard !stopping else { return }
		guard NSRunningApplication(processIdentifier: pid) != nil else { windowGone() }
		// The window list can briefly miss a window that still exists (for example while a
		// browser shows a date picker), so the window counts as gone only after two misses.
		guard let bounds = currentBounds() else {
			missedWindowChecks += 1
			if missedWindowChecks >= 2 { windowGone() }
			return
		}
		missedWindowChecks = 0
		if abs(bounds.width - windowSize.width) >= 1 || abs(bounds.height - windowSize.height) >= 1 {
			windowSize = bounds.size
			applyConfiguration()
		}
	}

	private func applyConfiguration() {
		guard let stream, let filter else { return }
		let next = makeConfiguration(size: windowSize, scale: CGFloat(filter.pointPixelScale))
		configuration = next
		stream.updateConfiguration(next) { [weak self] error in
			guard let error else { return }
			self?.nonFatal("config_failed", LiveWatch.describe(error))
		}
	}

	// MARK: Frames

	func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
		// Idle, blank and suspended frames carry no new content: dropping them is the change gate.
		guard type == .screen, sampleBuffer.isValid,
			let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
			let rawStatus = attachments.first?[.status] as? Int,
			SCFrameStatus(rawValue: rawStatus) == .complete,
			let pixelBuffer = sampleBuffer.imageBuffer
		else { return }
		autoreleasepool {
			if let image = LiveWatch.image(from: pixelBuffer) { emit(image) }
		}
	}

	func stream(_ stream: SCStream, didStopWithError error: Error) {
		DispatchQueue.main.async {
			guard !self.stopping else { return }
			if self.currentBounds() == nil { self.windowGone() }
			self.fail("capture_stopped", LiveWatch.describe(error))
		}
	}

	/// Copies a BGRA frame out of the stream's buffer pool so the pool can reuse it.
	private static func image(from buffer: CVPixelBuffer) -> CGImage? {
		guard CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess else { return nil }
		defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
		guard let base = CVPixelBufferGetBaseAddress(buffer),
			let space = CGColorSpace(name: CGColorSpace.sRGB)
		else { return nil }
		let width = CVPixelBufferGetWidth(buffer)
		let height = CVPixelBufferGetHeight(buffer)
		let bytesPerRow = CVPixelBufferGetBytesPerRow(buffer)
		let data = Data(bytes: base, count: bytesPerRow * height)
		guard let provider = CGDataProvider(data: data as CFData) else { return nil }
		let info = CGBitmapInfo(rawValue: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue)
		return CGImage(
			width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: bytesPerRow,
			space: space, bitmapInfo: info, provider: provider, decode: nil, shouldInterpolate: false,
			intent: .defaultIntent)
	}

	private static func jpeg(_ image: CGImage) -> Data? {
		let data = NSMutableData()
		guard let destination = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil) else { return nil }
		CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.7] as CFDictionary)
		guard CGImageDestinationFinalize(destination) else { return nil }
		return data as Data
	}

	/// Runs on the frame queue. The frame is held in memory only until stdout takes it.
	/// `requested` marks a keyframe the caller asked for, which is sent even when unchanged.
	private func emit(_ image: CGImage, requested: Bool = false) {
		guard let jpeg = LiveWatch.jpeg(image) else { return }
		guard jpeg.count <= LiveWatch.maxJpegBytes else {
			nonFatal("frame_too_large", "A frame exceeded the size limit and was dropped")
			return
		}
		// A requested keyframe is never replaced by a stream frame waiting with it.
		let keepRequest = requested || (deferredFrame?.requested ?? false)
		deferredFrame = (jpeg, image.width, image.height, LiveWatch.nowMs(), keepRequest)
		sendDeferredFrame()
	}

	/// Runs on the frame queue. Sends the newest waiting frame once the byte budget allows,
	/// otherwise retries when it has refilled. A newer frame replaces a waiting one, so only
	/// intermediate frames are lost and the latest state always arrives.
	private func sendDeferredFrame() {
		guard let frame = deferredFrame else { return }
		guard let bounds = currentBounds() else {
			deferredFrame = nil
			return
		}
		if !frame.requested, frame.jpeg == lastSentJpeg, bounds == lastSentBounds {
			deferredFrame = nil
			return
		}
		let now = ProcessInfo.processInfo.systemUptime
		frameTokens = min(
			LiveWatch.frameBytesPerSecond, frameTokens + (now - tokensRefilledAt) * LiveWatch.frameBytesPerSecond)
		tokensRefilledAt = now
		let cost = Double(frame.jpeg.count)
		guard cost <= frameTokens else {
			guard !deferredScheduled else { return }
			deferredScheduled = true
			let wait = (cost - frameTokens) / LiveWatch.frameBytesPerSecond
			frameQueue.asyncAfter(deadline: .now() + wait) { [weak self] in
				self?.deferredScheduled = false
				self?.sendDeferredFrame()
			}
			return
		}
		frameTokens -= cost
		deferredFrame = nil
		lastSentJpeg = frame.jpeg
		lastSentBounds = bounds
		output.sendFrame([
			"type": "frame",
			"jpeg": frame.jpeg.base64EncodedString(),
			"width": frame.width,
			"height": frame.height,
			"windowFrame": ["x": bounds.minX, "y": bounds.minY, "w": bounds.width, "h": bounds.height],
			"ts": frame.ts,
		])
	}

	/// One capture now, even when the window is idle.
	private func keyframe() {
		guard !stopping, !keyframePending, let filter else { return }
		keyframePending = true
		let configuration = self.configuration
		Task {
			do {
				let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
				self.frameQueue.async { autoreleasepool { self.emit(image, requested: true) } }
			} catch {
				self.nonFatal("keyframe_failed", LiveWatch.describe(error))
			}
			DispatchQueue.main.async { self.keyframePending = false }
		}
	}

	// MARK: Input

	private func installInputMonitors() -> (keyboard: Bool, pointer: Bool) {
		// A global key monitor installed without Accessibility or Input Monitoring can make macOS
		// ask the user, so it is installed only when one of them is already granted.
		let keyboardGranted = AXIsProcessTrusted() || CGPreflightListenEventAccess()
		let keys = !keyboardGranted ? nil : NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { [weak self] event in
			// Only the Escape comparison and the takeover tag are read; nothing else about the key.
			guard let self, !self.isOwnInput(event) else { return }
			self.keyPressed(isEscape: event.keyCode == LiveWatch.escapeKeyCode && !event.isARepeat)
		}
		let pointerEvents: NSEvent.EventTypeMask = [
			.leftMouseDown, .rightMouseDown, .otherMouseDown, .scrollWheel,
			.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged,
		]
		let pointer = NSEvent.addGlobalMonitorForEvents(matching: pointerEvents) { [weak self] event in
			guard let self, !self.isOwnInput(event) else { return }
			self.activity("mouse", at: LiveWatch.nowMs())
		}
		monitors = [keys, pointer].compactMap { $0 }
		return (keys != nil, pointer != nil)
	}

	/// Input the live session posted itself while it has the mouse (see TakeoverInput).
	private func isOwnInput(_ event: NSEvent) -> Bool {
		inputTag != 0 && event.cgEvent?.getIntegerValueField(.eventSourceUserData) == inputTag
	}

	/// Privacy: only "a key was pressed" leaves this process, plus a flag for Escape.
	private func keyPressed(isEscape: Bool) {
		let now = LiveWatch.nowMs()
		if isEscape { output.send(["type": "escape", "ts": now]) }
		activity("key", at: now)
	}

	/// Activity in the watched app only, while it is frontmost; activity in other apps is never
	/// reported. At most one line per kind every 200 ms, with the time rounded down to 500 ms.
	private func activity(_ kind: String, at now: Int) {
		guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return }
		if let last = lastActivityMs[kind], now - last < LiveWatch.activityIntervalMs { return }
		lastActivityMs[kind] = now
		let coarse = now / LiveWatch.activityResolutionMs * LiveWatch.activityResolutionMs
		output.send(["type": "user_activity", "kind": kind, "ts": coarse], droppable: true)
	}

	// MARK: Commands and lifecycle

	private func readCommands() {
		let thread = Thread { [unowned self] in
			let newline = Data([0x0A])
			var buffer = Data()
			while true {
				let chunk = FileHandle.standardInput.availableData
				if chunk.isEmpty {
					DispatchQueue.main.async { self.stop() }
					return
				}
				buffer.append(chunk)
				while let range = buffer.range(of: newline) {
					let line = buffer.subdata(in: 0..<range.lowerBound)
					buffer.removeSubrange(0..<range.upperBound)
					if !line.isEmpty { DispatchQueue.main.async { self.handleCommand(line) } }
				}
				// Commands are tiny; a runaway line is discarded instead of buffered.
				if buffer.count > 64 * 1024 { buffer.removeAll() }
			}
		}
		thread.name = "live-watch.stdin"
		thread.start()
	}

	private func handleCommand(_ line: Data) {
		guard let object = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any],
			let cmd = object["cmd"] as? String
		else { return nonFatal("invalid_command", "Commands are JSON objects with a cmd") }
		switch cmd {
		case "stop":
			stop()
		case "keyframe":
			keyframe()
		case "config":
			let edge = object["maxEdge"], interval = object["minIntervalMs"]
			let nextEdge = LiveWatchArguments.integer(edge, in: LiveWatchArguments.maxEdgeRange)
			let nextInterval = LiveWatchArguments.integer(interval, in: LiveWatchArguments.minIntervalRange)
			guard edge != nil || interval != nil, edge == nil || nextEdge != nil, interval == nil || nextInterval != nil else {
				return nonFatal("invalid_command", "config takes maxEdge 64-2048 and/or minIntervalMs 200-10000")
			}
			maxEdge = nextEdge ?? maxEdge
			minIntervalMs = nextInterval ?? minIntervalMs
			applyConfiguration()
		default:
			nonFatal("invalid_command", "Unknown command")
		}
	}

	private func nonFatal(_ code: String, _ message: String) {
		output.send(["type": "error", "code": code, "message": message, "fatal": false], droppable: true)
	}

	private func fail(_ code: String, _ message: String) -> Never {
		output.send(["type": "error", "code": code, "message": message, "fatal": true])
		output.finish(exitCode: 1)
	}

	private func windowGone() -> Never {
		output.send(["type": "window_gone"])
		output.finish(exitCode: 0)
	}

	private func stop() {
		guard !stopping else { return }
		stopping = true
		monitors.forEach { NSEvent.removeMonitor($0) }
		monitors.removeAll()
		guard let stream else { output.finish(exitCode: 0) }
		stream.stopCapture { _ in DispatchQueue.main.async { self.output.finish(exitCode: 0) } }
		DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.output.finish(exitCode: 0) }
	}
}

/// Entry for `--live-watch`; never returns to the RPC loop.
func runLiveWatch(_ arguments: [String]) -> Never {
	// A closed pipe ends the watch through a failed write, not SIGPIPE.
	signal(SIGPIPE, SIG_IGN)
	guard let parsed = LiveWatchArguments.parse(arguments) else {
		liveWatchStartupFailure("invalid_args", "Expected --pid <pid> --window <id> --max-edge <64-2048> --min-interval-ms <200-10000> [--exclude-bundle <id>]... [--exclude-pid <pid>]...")
	}
	guard #available(macOS 14.0, *) else {
		liveWatchStartupFailure("unsupported_os", "The live window watch requires macOS 14 or later")
	}
	LiveWatch(parsed).run()
}

private func liveWatchStartupFailure(_ code: String, _ message: String) -> Never {
	if let data = LiveWatchOutput.encode(["type": "error", "code": code, "message": message, "fatal": true]) {
		FileHandle.standardOutput.write(data)
	}
	exit(2)
}
