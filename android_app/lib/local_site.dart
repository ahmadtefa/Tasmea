import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

/// Presents the bundled web app at a stable, trustworthy loopback origin.
class LocalSite {
  LocalSite({int port = 17643}) : _port = port;

  final int _port;
  Uri get uri => Uri(
      scheme: 'http',
      host: 'localhost',
      port: _server?.port ?? _port,
      path: '/');
  static const _root = 'assets/site/';
  static const _model = '/offline/quran-fastconformer-int8.onnx';
  static const _types = {
    'html': 'text/html; charset=utf-8',
    'js': 'text/javascript; charset=utf-8',
    'mjs': 'text/javascript; charset=utf-8',
    'json': 'application/json',
    'webmanifest': 'application/manifest+json',
    'png': 'image/png',
    'wasm': 'application/wasm',
  };

  HttpServer? _server;
  late final Set<String> _assets;
  late final List<String> _modelParts;
  late final int _modelSize;

  Future<void> start() async {
    final bundle = jsonDecode(
      await rootBundle.loadString('${_root}bundle.json'),
    ) as Map<String, dynamic>;
    _assets = Set<String>.from(bundle['assets'] as List);
    _modelParts = List<String>.from(bundle['parts'] as List);
    _modelSize = bundle['size'] as int;
    final server = await HttpServer.bind(
      InternetAddress.loopbackIPv4,
      _port,
    );
    _server = server;
    server.listen(_serve);
  }

  Future<void> close() async {
    await _server?.close(force: true);
  }

  Future<void> _serve(HttpRequest request) async {
    final response = request.response;
    try {
      if (request.headers.value(HttpHeaders.hostHeader) != uri.authority) {
        response.statusCode = HttpStatus.forbidden;
        return;
      }
      if (request.method != 'GET' && request.method != 'HEAD') {
        response.statusCode = HttpStatus.methodNotAllowed;
        response.headers.set(HttpHeaders.allowHeader, 'GET, HEAD');
        return;
      }
      response.headers
        ..set(HttpHeaders.cacheControlHeader, 'no-store')
        ..set('X-Content-Type-Options', 'nosniff')
        ..set('Content-Security-Policy', "frame-ancestors 'none'");
      final path = request.uri.path;
      if (path == _model) {
        response.headers.contentType = ContentType.binary;
        // HEAD is a readiness check. GET streams one asset at a time to the worker.
        response.contentLength = _modelSize;
        if (request.method == 'GET') {
          for (final part in _modelParts) {
            response.add(await _bytes('model/$part'));
            await response.flush();
          }
        }
        return;
      }
      final asset = path == '/' ? 'index.html' : path.substring(1);
      if (!_assets.contains(asset)) {
        response.statusCode = HttpStatus.notFound;
        return;
      }
      final bytes = await _bytes(asset);
      response.headers.set(
        HttpHeaders.contentTypeHeader,
        _types[asset.split('.').last] ?? 'application/octet-stream',
      );
      response.contentLength = bytes.length;
      if (request.method == 'GET') response.add(bytes);
    } catch (_) {
      // A closed WebView can cancel a model transfer while it is in flight.
      try {
        response.statusCode = HttpStatus.internalServerError;
      } catch (_) {}
    } finally {
      try {
        await response.close();
      } catch (_) {}
    }
  }

  Future<Uint8List> _bytes(String path) async {
    final data = await rootBundle.load('$_root$path');
    return data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes);
  }
}
