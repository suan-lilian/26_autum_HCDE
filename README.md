# PlzReadPaper

논문을 모으고, 읽고, 이어볼수록 자라는 연구 펫. React + Vite + Firebase + react-force-graph + react-pdf.

## 데이터 구조 (Figma ERD와 동일)

모든 데이터는 `users/{uid}` 아래. PDF는 Storage `users/{uid}/pdfs/{paperId}.pdf`, Firestore엔 `pdfPath`만.

| 컬렉션 | 코드 |
|---|---|
| `users/{uid}` | `ensureUser` — 첫 로그인 때 생성 |
| `papers/{paperId}` (+ `axes` 내장 맵) | ID = S2 paperId, 수동 추가는 `manual_*`. `hasPdf=false` → 점선 노드 |
| `citations/{from}_{to}` | `source: "api"` 회색 실선 / `"user"` 회색 점선. 새로고침은 `api`만 지우고 다시 씀 |
| `annotations/{id}` | 하이라이트(마름모 노드) 또는 논문 전체 메모(`highlightText: null`, 사각형 노드), 6축 태그 |
| `links/{id}` | 출발은 항상 annotation → paper/annotation, 노란 점선 |
| `pet/state` | level·xp·stage(egg/baby/grown)·mood·position |
| `petMessages/{id}` | 펫 대화. `action: add_paper | find_pdf` |
| `activities/{id}` | add +10, read(다 읽음) +15, annotate +3 → 펫 xp |

코드 위치: 타입 `src/types.ts`, Firestore 작업 `src/lib/db.ts`, Semantic Scholar `src/lib/s2.ts`, 그래프 변환 `src/lib/graph.ts`, 펫 대화 `src/lib/pet.ts`.

## 설정

1. [Firebase 콘솔](https://console.firebase.google.com)에서 프로젝트 생성
   - **Authentication** → 로그인 방법 → Google 사용 설정
   - **Firestore Database** 생성
   - **Storage** 시작 (Blaze 요금제 필요할 수 있음)
   - 프로젝트 설정 → 내 앱 → 웹 앱 추가 → SDK 설정값 복사
2. `.env.example`을 `.env`로 복사하고 값 채우기
3. 보안 규칙 배포 (본인만 읽고 쓰기):
   ```bash
   npx firebase-tools login
   npx firebase-tools use --add      # 프로젝트 선택
   npx firebase-tools deploy --only firestore:rules,storage
   ```
4. **Storage CORS 설정** — 브라우저에서 PDF를 읽으려면 필요해요 (Google Cloud SDK의 `gsutil` 또는 `gcloud`):
   ```bash
   gcloud storage buckets update gs://<버킷이름> --cors-file=cors.json
   ```
5. 실행
   ```bash
   npm install
   npm run dev
   ```

(선택) [Semantic Scholar API key](https://www.semanticscholar.org/product/api#api-key-form)를 `VITE_S2_API_KEY`에 넣으면 429(요청 한도) 에러가 줄어요.

## 배포

```bash
npm run build
npx firebase-tools deploy --only hosting
```
배포 도메인은 Authentication → 설정 → 승인된 도메인에 자동 추가돼요.
