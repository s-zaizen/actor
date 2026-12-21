// PNG frames, and a WAV file where there is one, to an H.264 MP4 with what macOS has:
//   swift encode.swift <frames-dir> <out.mp4> <fps> [bits per second] [sound.wav]
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO

let args = CommandLine.arguments
let dir = URL(fileURLWithPath: args[1]), out = URL(fileURLWithPath: args[2])
let fps = Int32(args[3])!, rate = args.count > 4 ? Int(args[4])! : 1_500_000
let files = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
  .filter { $0.pathExtension == "png" && $0.lastPathComponent.hasPrefix("f") }
  .sorted { $0.lastPathComponent < $1.lastPathComponent }
func image(_ url: URL) -> CGImage {
  CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(url as CFURL, nil)!, 0, nil)!
}
let first = image(files[0]), width = first.width, height = first.height
try? FileManager.default.removeItem(at: out)
let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: rate, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    AVVideoExpectedSourceFrameRateKey: fps, AVVideoMaxKeyFrameIntervalKey: fps * 4,
  ],
])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB,
  kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
])
writer.shouldOptimizeForNetworkUse = true
writer.add(input)

// The sound is read as it is and written as AAC, a little ahead of the pictures so that the two interleave.
var heard: AVAssetReaderTrackOutput?, sound: AVAssetWriterInput?, reader: AVAssetReader?
if args.count > 5 {
  let asset = AVURLAsset(url: URL(fileURLWithPath: args[5]))
  let from = try AVAssetReader(asset: asset)
  let track = AVAssetReaderTrackOutput(track: asset.tracks(withMediaType: .audio)[0], outputSettings: [
    AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
    AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
  ])
  from.add(track)
  let to = AVAssetWriterInput(mediaType: .audio, outputSettings: [
    AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 160_000,
  ])
  to.expectsMediaDataInRealTime = false
  writer.add(to)
  (heard, sound, reader) = (track, to, from)
}
writer.startWriting()
writer.startSession(atSourceTime: .zero)
reader?.startReading()
// Each input takes what it is ready for, on a queue of its own: the writer keeps the two in step by itself.
let both = DispatchGroup()
func picture(_ n: Int) -> CVPixelBuffer {
  var made: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &made)
  let buffer = made!
  CVPixelBufferLockBaseAddress(buffer, [])
  let context = CGContext(
    data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height, bitsPerComponent: 8,
    bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
  context.draw(image(files[n]), in: CGRect(x: 0, y: 0, width: width, height: height))
  CVPixelBufferUnlockBaseAddress(buffer, [])
  return buffer
}
var next = 0
both.enter()
input.requestMediaDataWhenReady(on: DispatchQueue(label: "pictures")) {
  while input.isReadyForMoreMediaData {
    if next == files.count {
      input.markAsFinished()
      both.leave()
      return
    }
    adaptor.append(picture(next), withPresentationTime: CMTime(value: CMTimeValue(next), timescale: fps))
    next += 1
  }
}
if let heard, let sound {
  both.enter()
  sound.requestMediaDataWhenReady(on: DispatchQueue(label: "sound")) {
    while sound.isReadyForMoreMediaData {
      guard let samples = heard.copyNextSampleBuffer() else {
        sound.markAsFinished()
        both.leave()
        return
      }
      sound.append(samples)
    }
  }
}
both.wait()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
print(writer.status == .completed ? "wrote \(files.count) frames, \(width)x\(height)\(sound == nil ? "" : ", with sound")" : "failed: \(String(describing: writer.error))")
