import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:tasmee_app/local_site.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('the local site streams the full offline model and serves WASM',
      () async {
    HttpOverrides.global = null;
    final site = LocalSite(port: 0);
    await site.start();
    addTearDown(site.close);
    final client = HttpClient()..findProxy = (_) => 'DIRECT';
    addTearDown(() => client.close(force: true));

    Future<HttpClientResponse> request(String method, String path) async {
      final request = await client.openUrl(method, site.uri.resolve(path));
      return request.close();
    }

    const model = 'offline/quran-fastconformer-int8.onnx';
    final ready = await request('HEAD', model);
    expect(ready.statusCode, HttpStatus.ok);
    expect(ready.contentLength, 132305118);
    await ready.drain<void>();

    final result = await request('GET', model);
    expect(result.statusCode, HttpStatus.ok);
    expect(await result.fold<int>(0, (total, bytes) => total + bytes.length),
        ready.contentLength);

    final wasm =
        await request('HEAD', 'offline/ort/ort-wasm-simd-threaded.wasm');
    expect(wasm.headers.contentType?.mimeType, 'application/wasm');
    await wasm.drain<void>();

    final rejected = await request('POST', model);
    expect(rejected.statusCode, HttpStatus.methodNotAllowed);
    await rejected.drain<void>();
  });
}
