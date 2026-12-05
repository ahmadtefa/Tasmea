import 'dart:async';
import 'dart:collection';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:speech_to_text/speech_recognition_error.dart';
import 'package:speech_to_text/speech_recognition_result.dart';
import 'package:speech_to_text/speech_to_text.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'shim.dart';

const String kPagesUrl = 'https://khaledabdelsame84-create.github.io/Tasmea/';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  runApp(const TasmeeApp());
}

class TasmeeApp extends StatelessWidget {
  const TasmeeApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'تسميع',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorSchemeSeed: const Color(0xFF0B6B4F),
        scaffoldBackgroundColor: const Color(0xFFF6F1E7),
      ),
      home: const TasmeePage(),
    );
  }
}

class TasmeePage extends StatefulWidget {
  const TasmeePage({super.key});
  @override
  State<TasmeePage> createState() => _TasmeePageState();
}

class _TasmeePageState extends State<TasmeePage> {
  InAppWebViewController? _web;
  final SpeechToText _stt = SpeechToText();
  bool _sttReady = false;
  bool _wanted = false; // JS asked us to listen
  bool _listening = false;
  String _lang = 'ar-SA';
  String? _localeId;
  bool _loadedFallback = false;
  Timer? _restartTimer;
  int _failStreak = 0;

  @override
  void initState() {
    super.initState();
    WakelockPlus.enable();
  }

  @override
  void dispose() {
    WakelockPlus.disable();
    _restartTimer?.cancel();
    super.dispose();
  }

  Future<void> _js(String code) async {
    try {
      await _web?.evaluateJavascript(source: code);
    } catch (_) {}
  }

  Future<bool> _ensureStt() async {
    if (_sttReady) return true;
    _sttReady = await _stt.initialize(
      onStatus: _onStatus,
      onError: _onError,
      debugLogging: false,
    );
    return _sttReady;
  }

  Future<void> _pickLocale() async {
    final want = _lang.replaceAll('-', '_').toLowerCase();
    try {
      final locales = await _stt.locales();
      String norm(String s) => s.replaceAll('-', '_').toLowerCase();
      LocaleName? hit;
      for (final l in locales) {
        if (norm(l.localeId) == want) hit = l;
      }
      // fall back through other Arabic variants (Egypt, Saudi, anything "ar")
      for (final pref in ['ar_sa', 'ar_eg']) {
        if (hit != null) break;
        for (final l in locales) {
          if (norm(l.localeId) == pref) hit = l;
        }
      }
      if (hit == null) {
        for (final l in locales) {
          if (norm(l.localeId).startsWith('ar')) {
            hit = l;
            break;
          }
        }
      }
      _localeId = hit?.localeId ?? _lang.replaceAll('-', '_');
    } catch (_) {
      _localeId = _lang.replaceAll('-', '_');
    }
  }

  Future<void> _listenOnce() async {
    if (!_wanted) return;
    if (_stt.isListening) return;
    try {
      await _stt.listen(
        onResult: _onResult,
        localeId: _localeId,
        listenFor: const Duration(minutes: 5),
        /* a short endpointer: a final must land at a breath, not 20s after the ayah */
        pauseFor: const Duration(milliseconds: 1200),
        listenOptions: SpeechListenOptions(
          partialResults: true,
          cancelOnError: false,
          listenMode: ListenMode.dictation,
        ),
      );
      _listening = true;
    } catch (_) {
      _scheduleRestart(500);
    }
  }

  void _scheduleRestart(int ms) {
    _restartTimer?.cancel();
    if (!_wanted) return;
    _restartTimer = Timer(Duration(milliseconds: ms), () {
      if (_wanted) _listenOnce();
    });
  }

  String _altsJson(SpeechRecognitionResult r) {
    final out = <Map<String, dynamic>>[];
    for (final a in r.alternates) {
      if (a.recognizedWords.trim().isEmpty) continue;
      out.add({'t': a.recognizedWords, 'c': a.confidence});
    }
    if (out.isEmpty && r.recognizedWords.trim().isNotEmpty) {
      out.add({'t': r.recognizedWords, 'c': r.confidence});
    }
    return jsonEncode(out);
  }

  void _onResult(SpeechRecognitionResult r) {
    if (!_wanted) return;
    final json = _altsJson(r);
    if (json == '[]') return;
    _failStreak = 0;
    if (r.finalResult) {
      _js('window.__tasmeeSR&&__tasmeeSR.final($json)');
    } else {
      _js('window.__tasmeeSR&&__tasmeeSR.partial($json)');
    }
  }

  void _onStatus(String status) {
    // 'done' / 'notListening' = Android ended the session (silence etc.)
    if (status == 'done' || status == 'notListening') {
      _listening = false;
      if (_wanted) {
        _js('window.__tasmeeSR&&__tasmeeSR.segEnd()');
        _scheduleRestart(150);
      }
    }
  }

  void _onError(SpeechRecognitionError e) {
    _listening = false;
    if (!_wanted) return;
    final id = e.errorMsg;
    // normal "nothing heard" cases: just listen again
    if (id == 'error_no_match' || id == 'error_speech_timeout') {
      _js('window.__tasmeeSR&&__tasmeeSR.segEnd()');
      _scheduleRestart(150);
      return;
    }
    if (id == 'error_busy' || id == 'error_client') {
      _scheduleRestart(600);
      return;
    }
    _failStreak++;
    String code = 'network';
    if (id == 'error_permission') code = 'not-allowed';
    if (id == 'error_audio') code = 'audio-capture';
    if (id == 'error_language_not_supported' ||
        id == 'error_language_unavailable') code = 'language-not-supported';
    if (code == 'network' && _failStreak < 3) {
      _scheduleRestart(800);
      return;
    }
    _wanted = false;
    _js('window.__tasmeeSR&&__tasmeeSR.error(${jsonEncode(code)})');
  }

  Future<void> _onStart(Map args) async {
    _lang = (args['lang'] ?? 'ar-SA').toString();
    _wanted = true;
    _failStreak = 0;
    final ok = await _ensureStt();
    if (!ok) {
      _wanted = false;
      _js('window.__tasmeeSR&&__tasmeeSR.error("not-allowed")');
      return;
    }
    await _pickLocale();
    await _listenOnce();
  }

  Future<void> _onStop() async {
    _wanted = false;
    _restartTimer?.cancel();
    try {
      await _stt.cancel();
    } catch (_) {}
    _listening = false;
  }

  Future<void> _loadFallback() async {
    if (_loadedFallback) return;
    _loadedFallback = true;
    await _web?.loadFile(assetFilePath: 'assets/index.html');
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final w = _web;
        if (w != null && await w.canGoBack()) {
          await w.goBack();
        } else {
          SystemNavigator.pop();
        }
      },
      child: Scaffold(
        body: SafeArea(
          child: InAppWebView(
            initialUrlRequest: URLRequest(url: WebUri(kPagesUrl)),
            initialSettings: InAppWebViewSettings(
              javaScriptEnabled: true,
              domStorageEnabled: true,
              databaseEnabled: true,
              mediaPlaybackRequiresUserGesture: false,
              allowsInlineMediaPlayback: true,
              mixedContentMode:
                  MixedContentMode.MIXED_CONTENT_COMPATIBILITY_MODE,
              supportZoom: false,
              transparentBackground: false,
              useHybridComposition: true,
              allowFileAccessFromFileURLs: true,
              allowUniversalAccessFromFileURLs: true,
            ),
            initialUserScripts: UnmodifiableListView([
              UserScript(
                source: speechShimJs,
                injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
              ),
            ]),
            onWebViewCreated: (c) {
              _web = c;
              c.addJavaScriptHandler(
                handlerName: 'srStart',
                callback: (args) {
                  final m = (args.isNotEmpty && args[0] is Map)
                      ? args[0] as Map
                      : {};
                  _onStart(m);
                  return null;
                },
              );
              c.addJavaScriptHandler(
                handlerName: 'srStop',
                callback: (args) {
                  _onStop();
                  return null;
                },
              );
            },
            onPermissionRequest: (c, req) async => PermissionResponse(
              resources: req.resources,
              action: PermissionResponseAction.GRANT,
            ),
            onReceivedError: (c, req, err) {
              if (req.isForMainFrame ?? false) _loadFallback();
            },
            onReceivedHttpError: (c, req, resp) {
              if ((req.isForMainFrame ?? false) &&
                  (resp.statusCode ?? 200) >= 400) {
                _loadFallback();
              }
            },
          ),
        ),
      ),
    );
  }
}
