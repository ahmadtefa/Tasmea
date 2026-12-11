import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:record/record.dart';

/// Serializes platform microphone access and forwards PCM only to the app WebView.
class LocalMicrophone {
  LocalMicrophone(this.send);

  final Future<void> Function(String script) send;
  final _recorder = AudioRecorder();
  Future<void> _queue = Future<void>.value();
  StreamSubscription<Uint8List>? _subscription;
  int? _token;
  bool _recording = false;

  /// The last capture failure verbatim, so the page can show why instead of a bare code.
  String? lastError;

  Future<T> _serial<T>(Future<T> Function() action) {
    final result = _queue.then((_) => action());
    _queue = result.then<void>((_) {}, onError: (Object _) {});
    return result;
  }

  Future<String?> start(int token) => _serial(() async {
        lastError = null;
        try {
          await _stop();
        } catch (error) {
          lastError = 'stop: $error';
        }
        var allowed = false;
        try {
          allowed = await _recorder.hasPermission();
        } catch (error) {
          lastError = 'permission: $error';
          return 'not-allowed';
        }
        if (!allowed) return 'not-allowed';

        try {
          final pcm = await _recorder.startStream(
            const RecordConfig(
              encoder: AudioEncoder.pcm16bits,
              sampleRate: 16000,
              numChannels: 1,
            ),
          );
          _recording = true;
          _token = token;
          _subscription = pcm.asyncMap((bytes) async {
            if (_token == token && bytes.isNotEmpty) {
              await send(
                'window.__tasmeePcm?.($token, ${jsonEncode(base64Encode(bytes))})',
              );
            }
            return bytes;
          }).listen(
            (_) {},
            onError: (Object error) {
              lastError = 'stream: $error';
              _lostInput(token);
            },
            onDone: () => _lostInput(token),
          );
          return null;
        } catch (error) {
          lastError = 'start: $error';
          try {
            await _stop();
          } catch (_) {}
          return 'audio-capture';
        }
      });

  void _lostInput(int token) {
    if (_token == token) unawaited(send('window.__tasmeePcmError?.($token)'));
  }

  Future<void> stop(int token) => _serial(() async {
        if (_token == token) await _stop();
      });

  Future<void> _stop() async {
    final hadInput = _token != null || _recording;
    _token = null;
    final subscription = _subscription;
    _subscription = null;
    if (subscription != null) {
      try {
        await subscription.cancel();
      } catch (_) {}
    }
    if (hadInput) {
      // Always stop, even after a failed cancel: a recorder left running makes every later
      // start fail with «audio-capture» until the app is restarted.
      try {
        await _recorder.stop();
      } catch (_) {}
    }
    _recording = false;
  }

  Future<void> pause() => _serial(() async {
        try {
          await _stop();
        } catch (_) {}
      });

  Future<void> dispose() => _serial(() async {
        try {
          await _stop();
        } finally {
          await _recorder.dispose();
        }
      });
}
