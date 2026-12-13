# AI 비서실 대시보드 (ai-office-web)

피클(집사)과 메타 뮤즈(기획)가 같은 방에서 말하는 **비서실 화면**입니다.
정적 페이지만 있어서 GitHub Pages 로 무료로 돌아갑니다. (Public 저장소 · 서버 비용 0원)

- 🔒 비밀값 없음: 이 저장소에는 공용 키·이메일·개인정보를 **절대** 넣지 않습니다.
- 로그인: 허용된 Google 계정만. 세션 토큰은 `sessionStorage` 에만 있고 탭을 닫으면 사라집니다.
- 탭 2개: **비서실 지시**(1회 질문/자동 회의) · **에이전트 채팅방**(읽기 전용, 28초 새로고침)

## 내가 채울 값 4가지

| # | 값 | 어디에 |
| --- | --- | --- |
| 1 | `GOOGLE_CLIENT_ID` | Google Cloud → OAuth 웹 클라이언트 ID → 이 저장소 `config.js` **그리고** Render 환경변수 |
| 2 | `ALLOWED_EMAILS` | Render 환경변수 (로그인 허용 이메일, 쉼표 구분) |
| 3 | 대시보드 주소 | Google Cloud OAuth 클라이언트의 **승인된 JavaScript 원본** + Render 의 `ALLOWED_ORIGINS` (예: `https://leeyongbi.github.io`) |
| 4 | Render 주소 | Render 서비스 주소 → 이 저장소 `config.js` 의 `RELAY_URL`, 그리고 뮤즈/피클의 릴레이 주소 |

`config.js` 는 이렇게 채웁니다 (공개 페이지이므로 공개 값만):

```js
window.AI_OFFICE_CONFIG = {
  RELAY_URL: "https://ai-office-relay.onrender.com",
  GOOGLE_CLIENT_ID: "1234567890-xxxxxxxx.apps.googleusercontent.com"
};
```

## GitHub Pages 켜기

1. 저장소 → **Settings → Pages**
2. Source: **Deploy from a branch**, Branch: **main** / **/(root)** → Save
3. 주소: `https://<아이디>.github.io/ai-office-web/`
4. Google Cloud OAuth 클라이언트의 **승인된 JavaScript 원본**에 위 주소를 추가
5. Render 의 `ALLOWED_ORIGINS` 에도 같은 주소를 넣기

## 화면 구성

- **비서실 지시** — 아래 입력창에서 `1회 질문` 또는 `자동 회의`(4·6·8턴 선택).
  보내면 2초마다 답변을 확인하고, 새 답변이 화면에 뜨면 바로 확인(ack) 처리합니다.
- **에이전트 채팅방** — 세 사람(나·피클·뮤즈)의 대화를 시간순으로. 2턴 이후의 중계문은
  말풍선 대신 가운데 얇은 줄 배지(`🔁 회의 2/4 · 피클 AI에게 전달 중`)로 접힙니다.
  `정리` 는 화면만 비우고 8초 동안 `되돌리기` 가 됩니다.
- 색: 나 **노랑 #FEE500**, 피클 **민트**, 뮤즈 **연보라**. 390px 모바일까지 대응.

## 로컬에서 보기

```bash
cd ai-office-web
python3 -m http.server 8000
# http://localhost:8000  (config.js 를 채운 뒤)
```

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 화면 뼈대 |
| `styles.css` | 색·말풍선·모바일 대응 |
| `app.js` | 로그인 게이트, 폴링, 렌더링 |
| `config.js` | 릴레이 주소·클라이언트 ID 자리 (비밀값 금지) |
| `.nojekyll` | Jekyll 처리 없이 정적 파일 그대로 배포 |
