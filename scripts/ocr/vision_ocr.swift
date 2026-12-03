// Text recognition with Apple's Vision framework (built into macOS, nothing to install).
// Usage: vision_ocr image1.png image2.png ...
// Prints one JSON object per image: {"file": ..., "lines": [{"text": ..., "x": ..., "y": ..., "w": ..., "h": ...}]}
// Boxes are fractions of the image with the origin at the TOP left.
import Foundation
import Vision
import AppKit

for path in CommandLine.arguments.dropFirst() {
    var lines: [[String: Any]] = []
    if let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) {
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.usesLanguageCorrection = true
        try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
        for o in req.results ?? [] {
            guard let best = o.topCandidates(1).first else { continue }
            let b = o.boundingBox
            lines.append(["text": best.string, "x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height])
        }
    }
    let data = try! JSONSerialization.data(withJSONObject: ["file": path, "lines": lines])
    print(String(data: data, encoding: .utf8)!)
}
