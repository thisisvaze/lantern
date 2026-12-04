import Foundation
import PDFKit

func extractFile(_ path: String) {
    guard let doc = PDFDocument(url: URL(fileURLWithPath: path)) else { return }
    print("===FILE: \(path)===")
    for p in 0..<doc.pageCount {
        guard let page = doc.page(at: p), let full = page.string else { continue }
        let ns = full as NSString
        var rows: [(y: CGFloat, x: CGFloat, text: String)] = []
        var idx = 0
        while idx < ns.length {
            let lineRange = ns.lineRange(for: NSRange(location: idx, length: 0))
            let end = lineRange.location + lineRange.length
            var loc = lineRange.location
            var prevY: CGFloat? = nil
            var prevXEnd: CGFloat = 0
            var buf = ""
            var segX: CGFloat = 0
            while loc < end {
                let r = NSRange(location: loc, length: 1)
                let ch = ns.substring(with: r)
                if ch == "\n" || ch == "\r" {
                    loc += 1
                    continue
                }
                if let sel = page.selection(for: r) {
                    let b = sel.bounds(for: page)
                    if b.width > 0 || b.height > 0 {
                        if let py = prevY, abs(b.midY - py) > 3.5 {
                            let t = buf.trimmingCharacters(in: .whitespaces)
                            if !t.isEmpty { rows.append((py, segX, t)) }
                            buf = ch
                            prevY = b.midY
                            segX = b.minX
                            prevXEnd = b.maxX
                        } else if prevY == nil {
                            prevY = b.midY
                            segX = b.minX
                            prevXEnd = b.maxX
                            buf = ch
                        } else if b.minX - prevXEnd > 10 {
                            let t = buf.trimmingCharacters(in: .whitespaces)
                            if !t.isEmpty { rows.append((prevY!, segX, t)) }
                            buf = ch
                            segX = b.minX
                            prevXEnd = b.maxX
                        } else {
                            buf += ch
                            prevXEnd = max(prevXEnd, b.maxX)
                        }
                    } else {
                        buf += ch
                    }
                } else {
                    buf += ch
                }
                loc += 1
            }
            let t = buf.trimmingCharacters(in: .whitespaces)
            if !t.isEmpty, let py = prevY { rows.append((py, segX, t)) }
            idx = end
        }
        rows.sort { $0.y > $1.y }
        var grouped: [[(y: CGFloat, x: CGFloat, text: String)]] = []
        for item in rows {
            if let last = grouped.last, abs(last[0].y - item.y) <= 3.5 {
                grouped[grouped.count - 1].append(item)
            } else {
                grouped.append([item])
            }
        }
        for g in grouped {
            let sorted = g.sorted { $0.x < $1.x }
            print(sorted.map { $0.text }.joined(separator: "\t"))
        }
    }
}

for arg in CommandLine.arguments.dropFirst() {
    extractFile(arg)
}
