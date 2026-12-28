# Begent Store 업데이트 확인 API 규격서 (v1)

> 대상: Begent Store(https://store.begentgroup.com)에 올린 **Android·PC(Windows) 앱**에 "새 버전이 있습니다" 알림을 넣는 개발자와 Claude Code.
> 이 문서만 읽고 구현을 끝낼 수 있게 썼다. 최신본: <https://store.begentgroup.com/docs/update-api>

---

## 0. 한눈에 보기

1. 내 앱의 **slug(앱 ID)** 를 확인한다 (§1).
2. 앱이 시작할 때(하루 한 번 정도) `GET /api/v1/apps/{slug}/version?platform=android&current={내 버전}` 을 호출한다 (§2).
3. 응답의 `update_available` 이 `true` 이면 "업데이트" 대화상자를 띄우고, 사용자가 누르면 **시스템 브라우저로 `page_url`** 을 연다 (§4).
   - `page_url` 은 스토어의 앱 페이지다. 사용자는 거기서 변경 사항을 보고 다운로드 버튼을 누른다.
   - 바로 파일을 받게 하려면 `latest.download_url` 을 연다.
4. 네트워크 오류·404 등 실패는 **조용히 무시**하고 앱을 계속 실행한다.

인증 없음, 모든 출처 허용(CORS `*`), 응답은 JSON(UTF-8).

---

## 1. 앱 ID (slug)

스토어 앱 페이지 주소 `https://store.begentgroup.com/#/app/{slug}` 의 `{slug}` 부분이다. 앱 주인(또는 관리자)으로 로그인하면 앱 상세 페이지의 **"업데이트 확인 API"** 상자에서도 볼 수 있다. slug 는 바뀌지 않으므로 앱 코드에 상수로 넣는다.

현재 등록된 앱 (2026-12-28 기준):

| 앱 | slug | 플랫폼 |
|---|---|---|
| boasting | `boasting` | windows |
| 미니 퍼즐 | `app-40a580` | android |
| 보드게임 파티 | `app-b08d52` | android |
| 영상통화 | `app-86d374` | android, windows |
| 스터디노트 | `app-b3e888` | android |
| 이북 리더 | `app-025e05` | android |
| 풀고 | `app-3193cc` | android, windows, web |

> **버전 문자열을 맞출 것.** 스토어에 올릴 때 쓰는 버전(`store.mjs deploy … --version 1.2.0`)과 앱이 자기 버전으로 보내는 값(Android `versionName`, Electron `app.getVersion()`, `package.json` `version`)을 **같은 형식**으로 쓴다. 예: 스토어 `1.2.0` ↔ 앱 `1.2.0`. (`versionCode` 같은 정수는 스토어에 없다.)

---

## 2. 버전 확인

```
GET https://store.begentgroup.com/api/v1/apps/{slug}/version
```

| 쿼리 | 필수 | 설명 |
|---|---|---|
| `platform` | 선택 | `android` · `windows` · `web`. 주면 그 플랫폼의 `latest` 를 함께 돌려준다. |
| `current` | 선택 | 지금 실행 중인 앱 버전 (예: `1.2.0`). `platform` 과 같이 주면 `update_available` 을 계산해 준다. |

### 2.1 응답 예 — `?platform=android&current=1.0.5`

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
Cache-Control: public, max-age=60
Access-Control-Allow-Origin: *
```
```json
{
  "slug": "app-3193cc",
  "name": "풀고",
  "page_url": "https://store.begentgroup.com/app/app-3193cc",
  "platforms": {
    "windows": {
      "platform": "windows",
      "version": "1.0.3",
      "notes": "",
      "released_at": "2026-12-27T07:03:34.822Z",
      "page_url": "https://store.begentgroup.com/app/app-3193cc",
      "file_name": "Pulgo-Setup-1.0.3.exe",
      "size": 81234567,
      "sha256": "9f2c…",
      "download_url": "https://store.begentgroup.com/dl/52"
    },
    "android": { "platform": "android", "version": "1.0.6", "…": "…" },
    "web": {
      "platform": "web",
      "version": "1.0.0",
      "notes": "",
      "released_at": "2026-12-26T…Z",
      "page_url": "https://store.begentgroup.com/app/app-3193cc",
      "url": "https://pulgo.begentgroup.com",
      "download_url": null,
      "open_url": "https://store.begentgroup.com/go/41"
    }
  },
  "platform": "android",
  "latest": {
    "platform": "android",
    "version": "1.0.6",
    "notes": "버그 수정",
    "released_at": "2026-12-27T15:12:02.438Z",
    "page_url": "https://store.begentgroup.com/app/app-3193cc",
    "file_name": "app-release.apk",
    "size": 12345678,
    "sha256": "4be1…",
    "download_url": "https://store.begentgroup.com/dl/60"
  },
  "current": "1.0.5",
  "update_available": true
}
```

### 2.2 필드

| 필드 | 형식 | 설명 |
|---|---|---|
| `slug` | string | 앱 ID |
| `name` | string | 스토어에 표시되는 앱 이름 |
| `page_url` | string | 스토어 앱 페이지 (브라우저로 열 주소) |
| `platforms` | object | 올라간 플랫폼만 키로 들어 있다 (`windows`/`android`/`web`). 값은 아래 *버전 정보* |
| `platform` | string | 요청한 `platform` (줬을 때만) |
| `latest` | object | 요청한 플랫폼의 *버전 정보* (`platform` 을 줬을 때만) |
| `current` | string | 요청한 `current` 그대로 (줬을 때만) |
| `update_available` | boolean | `latest.version` 이 `current` 보다 높으면 `true` (`platform`·`current` 를 모두 줬을 때만, §3) |

*버전 정보*

| 필드 | 형식 | 설명 |
|---|---|---|
| `platform` | string | `windows` · `android` · `web` |
| `version` | string | 스토어에 올린 버전 문자열. 빈 문자열일 수 있음(웹앱) |
| `notes` | string | 변경 사항 (여러 줄 가능, 없으면 `""`) |
| `released_at` | string | 올린 시각, ISO 8601 UTC |
| `page_url` | string | 스토어 앱 페이지 |
| `download_url` | string \| null | 파일 바로 받기 주소 (다운로드 수 집계됨). 웹앱은 `null` |
| `file_name` | string | 파일 이름 (웹앱에는 없음) |
| `size` | number | 바이트 (웹앱에는 없음) |
| `sha256` | string | 파일 SHA-256 hex (웹앱에는 없음) |
| `url` / `open_url` | string | 웹앱만: 실제 주소 / 스토어를 거쳐 여는 주소 |

- "최신"은 **그 플랫폼에 가장 최근에 올린 공개 파일**이다. 스토어 페이지의 다운로드 버튼이 받는 파일과 같다.
- 앞으로 필드가 **추가될 수는 있지만** 위 필드의 이름·의미는 바꾸지 않는다. 모르는 필드는 무시하도록 파싱한다.
- 응답은 최대 60초 캐시될 수 있다. 새 버전을 올리고 1분 안에는 이전 버전이 보일 수 있다.

### 2.3 오류

오류도 JSON 이다: `{ "error": "사람이 읽는 메시지", "code": "기계용 코드" }`

| HTTP | code | 뜻 |
|---|---|---|
| 404 | `app_not_found` | slug 가 없거나 앱이 아님(전자책·음악·동영상) |
| 404 | `no_release` | 그 플랫폼으로 올라간 파일이 없음 |
| 400 | `bad_platform` | `platform` 값이 `windows`/`android`/`web` 이 아님 |
| 5xx | — | 서버 오류. 다음에 다시 확인 |

**앱은 어떤 오류든 사용자에게 알리지 말고 무시한다.**

---

## 3. 버전 비교 규칙 (`update_available`)

서버는 다음 규칙으로 `latest.version` 과 `current` 를 비교한다. 앱이 직접 비교할 때도 같은 규칙을 쓰면 된다.

1. 앞의 `v`/`V` 와 공백을 뗀다 (`v1.2.0` → `1.2.0`).
2. 맨 앞의 `숫자(.숫자)*` 부분을 점으로 나눠 **숫자로** 차례로 비교한다. 모자란 자리는 0. → `1.10 > 1.9`, `1.0 == 1.0.0`, `2 > 1.9.9`
3. 숫자 부분이 같으면 뒤에 붙은 접미사로: 접미사 없는 쪽이 최신(`1.0.0 > 1.0.0-beta`), 둘 다 있으면 숫자를 인식하는 문자열 비교(`-beta.10 > -beta.2`).
4. 어느 한쪽이 숫자로 시작하지 않으면 비교할 수 없으므로 **두 문자열이 다르면 `true`**.

`update_available` 은 스토어 버전이 **더 높을 때만** `true` 다. 개발 중인 앱(스토어보다 높은 버전)에는 알림이 뜨지 않는다.

---

## 4. 브라우저로 이동하는 주소

| 주소 | 동작 |
|---|---|
| `https://store.begentgroup.com/app/{slug}` | 스토어 앱 페이지로 이동 (= `page_url`). **권장** — 변경 사항·용량을 보고 사용자가 직접 받는다. 기기에 맞는 플랫폼 버튼이 강조된다. |
| `https://store.begentgroup.com/app/{slug}/download/android` | 그 플랫폼의 최신 파일을 바로 받는다 (`windows` 도 같음). API 호출 없이 "최신 버전 받기" 링크를 걸 때 |
| `latest.download_url` | 위와 같은 파일 (API 응답 시점의 파일) |

- 반드시 **시스템 기본 브라우저**로 연다 (Android `Intent.ACTION_VIEW`, Electron `shell.openExternal`, Windows `Process.Start(UseShellExecute=true)`). 앱 내부 WebView 로 열면 APK·EXE 다운로드가 동작하지 않는다.
- Android 에서 APK 를 받은 뒤 설치하려면 사용자가 브라우저에 "출처를 알 수 없는 앱 설치"를 허용해야 할 수 있다. 스토어 페이지에 안내가 있다.

---

## 5. 예제 코드

### 5.1 Android (Kotlin, 추가 라이브러리 없음)

`AndroidManifest.xml` 에 `<uses-permission android:name="android.permission.INTERNET" />` 가 있어야 한다.

```kotlin
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import org.json.JSONObject
import kotlin.concurrent.thread

object StoreUpdate {
    private const val STORE = "https://store.begentgroup.com"
    private const val SLUG = "app-3193cc"            // ← 내 앱의 slug

    /** Activity.onCreate 등에서 호출. 실패는 조용히 무시한다. */
    fun check(activity: Activity) {
        val prefs = activity.getSharedPreferences("store_update", 0)
        val now = System.currentTimeMillis()
        if (now - prefs.getLong("checked_at", 0) < 12 * 3600_000L) return   // 12시간에 한 번
        val current = activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: return
        thread {
            try {
                val url = URL("$STORE/api/v1/apps/$SLUG/version?platform=android&current=" + URLEncoder.encode(current, "UTF-8"))
                val conn = (url.openConnection() as HttpURLConnection).apply { connectTimeout = 5000; readTimeout = 5000 }
                if (conn.responseCode != 200) return@thread
                val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                prefs.edit().putLong("checked_at", now).apply()
                if (!json.optBoolean("update_available")) return@thread
                val latest = json.getJSONObject("latest")
                val version = latest.getString("version")
                if (prefs.getString("skipped", null) == version) return@thread     // "나중에" 누른 버전
                val pageUrl = latest.getString("page_url")
                activity.runOnUiThread {
                    if (activity.isFinishing) return@runOnUiThread
                    AlertDialog.Builder(activity)
                        .setTitle("새 버전 $version")
                        .setMessage(latest.optString("notes").ifBlank { "새 버전이 나왔습니다. 스토어에서 받으세요." })
                        .setPositiveButton("업데이트") { _, _ ->
                            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(pageUrl)))
                        }
                        .setNegativeButton("나중에") { _, _ -> prefs.edit().putString("skipped", version).apply() }
                        .show()
                }
            } catch (_: Exception) { /* 무시 */ }
        }
    }
}
```

Jetpack Compose 앱이면 같은 요청을 `LaunchedEffect` + `withContext(Dispatchers.IO)` 로 하고 `AlertDialog` 컴포저블을 쓴다. 브라우저 열기는 `LocalUriHandler.current.openUri(pageUrl)` 또는 위의 `Intent`.

### 5.2 PC — Electron (main 프로세스)

```js
const { app, dialog, shell } = require('electron');

const STORE = 'https://store.begentgroup.com';
const SLUG = 'app-86d374';                          // ← 내 앱의 slug

async function checkStoreUpdate(win) {
  try {
    const url = `${STORE}/api/v1/apps/${SLUG}/version?platform=windows&current=${encodeURIComponent(app.getVersion())}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const j = await res.json();
    if (!j.update_available) return;
    const { response } = await dialog.showMessageBox(win, {
      type: 'info', buttons: ['업데이트', '나중에'], defaultId: 0, cancelId: 1,
      title: '업데이트', message: `새 버전 ${j.latest.version} 이 있습니다.`, detail: j.latest.notes || '',
    });
    if (response === 0) shell.openExternal(j.latest.page_url);
  } catch { /* 무시 */ }
}

app.whenReady().then(() => { /* 창 만든 뒤 */ setTimeout(() => checkStoreUpdate(mainWindow), 3000); });
```

`app.getVersion()` 은 `package.json` 의 `version` 이다. 스토어에 올리는 버전과 같게 유지한다.

### 5.3 PC — C# / .NET (WinForms·WPF)

```csharp
using System.Diagnostics;
using System.Net.Http;
using System.Text.Json;

static async Task CheckStoreUpdateAsync(string current)
{
    const string slug = "boasting";                 // ← 내 앱의 slug
    try
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
        var json = await http.GetStringAsync(
            $"https://store.begentgroup.com/api/v1/apps/{slug}/version?platform=windows&current={Uri.EscapeDataString(current)}");
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (!root.TryGetProperty("update_available", out var up) || !up.GetBoolean()) return;
        var latest = root.GetProperty("latest");
        var r = MessageBox.Show($"새 버전 {latest.GetProperty("version").GetString()} 이 있습니다. 스토어에서 받을까요?",
                                "업데이트", MessageBoxButtons.YesNo);
        if (r == DialogResult.Yes)
            Process.Start(new ProcessStartInfo(latest.GetProperty("page_url").GetString()!) { UseShellExecute = true });
    }
    catch { /* 무시 */ }
}
```

### 5.4 curl 로 확인

```bash
curl -s "https://store.begentgroup.com/api/v1/apps/app-3193cc/version?platform=android&current=1.0.5"
curl -s "https://store.begentgroup.com/api/v1/apps/app-3193cc/version"          # 모든 플랫폼
```

---

## 6. 체크리스트

- [ ] slug 를 상수로 넣었다 (§1)
- [ ] 앱 버전 문자열과 스토어에 올리는 버전이 같은 형식이다
- [ ] 백그라운드 스레드/비동기로 호출하고, 타임아웃(5초)과 호출 간격(예: 12시간)을 뒀다
- [ ] 실패·오류는 무시한다
- [ ] 사용자가 "나중에"를 누른 버전은 다시 묻지 않는다 (선택)
- [ ] `page_url` 을 **시스템 브라우저**로 연다
- [ ] 새 버전을 스토어에 올린 뒤(1분 캐시 후) 이전 버전 앱에서 알림이 뜨는지 확인했다

문의·관리: 스토어 관리자 화면(관리자 계정), 서버 `ssh guest` → `/opt/storeweb`, 로그 `sudo docker logs storeweb`.
