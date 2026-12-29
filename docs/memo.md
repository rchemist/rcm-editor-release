# 메모 모드 (`@rchemist/editor/memo`)

바로 쓰는 메모형 편집기입니다(본문 위 [도구 막대](#도구-막대)는 선택 기능). 줄 처음의 Markdown 기호로 블록을 바꾸고, 글을 고르면 서식 메뉴가 뜨며, 휴대폰에서는 자판 위에 단추 줄이 붙습니다. 사진(설명 글 포함)과 링크 카드를 넣을 수 있고, 결과는 작은 고정 스키마의 tiptap JSON입니다.

Word형 `RcmEditor`(`./react`)와는 별도 서브패스입니다. 메모 모드만 쓰는 앱의 번들에는 표·글꼴·찾기·HTML 소스 모드·인쇄 코드가 들어가지 않습니다.

## 빠른 사용

```tsx
import '@rchemist/editor/styles.css';
import { MemoEditor } from '@rchemist/editor/memo';

<MemoEditor
  defaultValue={initialJson}
  placeholder="무엇이든 적어 보세요"
  onChange={({ json }) => save(json)}
  resolveAsset={(id) => assetUrl(id)}
  uploadImage={async (file) => {
    const asset = await uploadPhoto(file); // 여러 단계 업로드도 여기서
    return { src: asset.id, width: asset.width, height: asset.height };
  }}
  onUploadError={(error) => showError(error.cause)}
  fetchLinkCard={(url) => api.linkCard(url)} // { title, description, site, imageAsset } | null
/>;
```

## 스키마

| 노드 | 내용 |
| -- | -- |
| `paragraph`, `heading`(level 1만), `blockquote`, `codeBlock`(`language`), `horizontalRule`, `hardBreak` | StarterKit 그대로 |
| `bulletList`, `orderedList`, `listItem` | 항목은 문단 하나, 중첩 없음 |
| `image` | 속성 `src`, `alt`, `width`, `height`. 설명 글은 노드의 인라인 내용(굵게·기울임·밑줄·링크) |
| `linkCard` | 속성 `url`, `title`, `description`, `site`, `imageAsset`, `pending` |

꾸밈은 `bold`, `italic`, `underline`, `code`, `link`(`http`·`https`·`mailto`만)입니다. 불러오는 JSON·HTML·붙여넣기에서 스키마에 없는 노드·꾸밈·속성은 **버립니다**(글자는 들어갈 자리가 있으면 남김, 중첩 목록은 평평하게). Word형 편집기의 무손실 보존 기능은 메모 모드에 없습니다.

입력 규칙: `# ` 소제목, `> ` 인용, `- ` 글머리 목록, `1. ` 번호 목록, ```` ``` ```` 코드, `---` 구분선. Shift+Enter는 줄바꿈입니다.

## 사진

- `src`에는 호스트가 저장하는 값(URL 또는 `a_7f3k2m9x` 같은 자원 ID)이 그대로 들어갑니다. `http:`·`https:`·`data:`·`blob:`이 아닌 `src`는 화면에 보일 때만 `resolveAsset(src)`로 주소를 얻습니다(동기·Promise 모두 가능). 풀지 못하면 빈 상자(`data-asset-state="missing"`)로 보입니다.
- 고르기·붙여넣기·끌어다 놓기로 넣은 사진은 즉시 미리보기로 보이고 뒤에서 올라갑니다. 미리보기는 문서 밖 장식이라 JSON에 `blob:`이 들어가지 않습니다. 여러 장은 고른 순서대로 들어갑니다.
- 목록 항목에는 사진이 들어갈 수 없어서, 항목에서 넣은 사진은 목록 밑(뒤에 항목이 더 있으면 항목 사이)에 들어갑니다. 자리 표시도 사진이 들어갈 그 자리에 블록으로 보입니다.
- 올리는 중인 수: `onPendingUploadsChange(count)`, `ref.current.pendingUploads()`, `ref.current.whenUploadsSettled()`. 공개 전 대기에 씁니다.
- 실패하면 `onUploadError(error, file)`가 불리고(`error.cause`가 업로더가 던진 값) 자리 표시에 다시 시도·닫기가 나옵니다.
- 오프라인 사진처럼 호스트가 직접 관리하는 사진은 임시 ID(`local_<uuid>`)로 넣고 `resolveAsset`이 기기 미리보기 주소를 돌려주게 한 뒤, 업로드가 끝나면 바꿉니다.

```ts
editor.commands.insertImage({ src: 'local_42', width: 1200, height: 900 });
// 나중에
editor.commands.replaceImageSrc('local_42', { src: 'a_7f3k2m9x', width: 1200, height: 900 });
```

## 링크 카드

- 빈 줄에 `http(s)` 주소 하나를 붙여 넣으면 카드가 `pending` 상태로 바로 들어가고 `fetchLinkCard(url)` 결과로 채워집니다. `null`·오류·`fetchLinkCard` 없음이면 주소만 있는 카드가 됩니다. 메타데이터 수집(SSRF 방어 포함)은 호스트 서버의 일입니다.
- 글을 고른 채 주소를 붙여 넣으면 카드가 아니라 링크 꾸밈이 됩니다.
- 명령: `insertLinkCard(url)`, `updateLinkCard(url, attrs)`, `linkCardToLink(pos?)`(카드를 글자 링크로 되돌림). `pending: true`로 저장된 카드를 다시 열면 한 번 더 가져옵니다.

## 선택 메뉴와 자판 단추 줄

- `selectionMenu`(기본 켬): 굵게·기울임·밑줄·링크(추가·수정·제거)·블록 바꾸기. `selectionMenu={{ items: ['bold', 'link'] }}`로 고르거나 `false`로 끕니다. 터치 기기에서는 선택 영역 **아래**에 떠서 기본 선택 손잡이·OS 메뉴를 가리지 않습니다. iPhone·iPad에서는 시스템 메뉴 자리를 비워 두므로 글에서 조금 더 떨어져 뜨고, 아래에 자리가 없으면 위로 옮깁니다. IME 조합 중에는 숨습니다.
- `keyboardBar`: `'auto'`(기본, 터치 기기에서 편집 중일 때만) · `'always'` · `false`. `visualViewport`로 화면 자판 바로 위에 붙습니다. 단추는 `keyboardBarItems`로 바꿉니다.

```tsx
import { memoBarItems, resolveMemoLabels } from '@rchemist/editor/memo';
const labels = resolveMemoLabels();
<MemoEditor
  keyboardBarItems={[
    memoBarItems.photo(labels, { onPick: (files) => pickHandler(files) }),
    memoBarItems.heading(labels),
    { id: 'card', label: '카드', run: (editor) => openCardDialog(editor) },
  ]}
/>;
```

- 글이 골라져 있는지는 루트 요소의 `data-selection="1|0"`과 `onSelectionChange({ empty })`로 알 수 있습니다.
- 라벨은 `labels`(부분 지정, 나머지는 한국어 기본값)로 바꿉니다. 스타일은 `.rcm-memo` 아래 CSS 변수(`styles.css`의 토큰)로 바꿉니다.

## 도구 막대

본문 위에 일반 흐름으로 놓이며, 편집 중이 아니어도 보입니다. 기본은 꺼짐입니다.

```tsx
<MemoEditor toolbar="auto" toolbarSticky />
```

| prop | 값 | 설명 |
| -- | -- | -- |
| `toolbar` | `false`(기본) · `'auto'` · `'always'` | `'auto'`는 정밀 포인터(`pointer: fine`)에서만 보이고, 터치 기기는 자판 단추 줄을 그대로 씁니다. `readonly`면 숨깁니다. |
| `toolbarItems` | `readonly MemoBarItem[]` | 기본값 `defaultMemoToolbarItems(labels)`: 굵게·기울임·밑줄·링크·제목·인용·글머리 목록·번호 목록·코드 블록·구분선·사진 |
| `toolbarSticky` | `boolean` | 긴 글에서 스크롤 컨테이너 위쪽에 붙입니다. 고정 헤더가 있으면 CSS 변수 `--rcm-memo-toolbar-top`으로 위치를 내립니다. 조상 요소의 `overflow` 설정에 따라 붙지 않을 수 있습니다(CSS `position: sticky`). |

- 링크 단추는 선택 메뉴와 같은 입력 줄(추가·수정·제거)을 막대 아래에 엽니다. 고른 글이 없으면 입력한 주소가 그대로 링크 글자가 됩니다.
- 키보드: 막대는 `role="toolbar"`이고 Tab 한 번으로 들어가며 ←·→·Home·End로 단추를 옮깁니다. 켜고 끄는 단추는 `aria-pressed`를 가집니다. Escape는 링크 줄을 닫고 본문으로 돌아갑니다.
- `memoBarItems`의 `bold`, `italic`, `underline`, `link`, `heading`, `quote`, `bulletList`, `orderedList`, `codeBlock`, `divider`, `photo`와 직접 만든 `MemoBarItem`으로 구성합니다. 같은 항목을 `keyboardBarItems`에도 넣을 수 있습니다(자판 단추 줄의 기본 구성은 그대로이며, `link`는 도구 막대가 있어야 동작합니다). 항목에 `title`(도움말, 기본값 `label`)과 `shortcut`(`Shift-Mod-t` 같은 ProseMirror 키 이름, 도움말에 표시만 함), `className`(단추에 붙음)을 줄 수 있습니다.

```tsx
const labels = resolveMemoLabels();
<MemoEditor
  keyboardBarItems={[
    ...defaultMemoBarItems(labels),
    memoBarItems.codeBlock(labels),
    memoBarItems.divider(labels),
  ]}
/>;
```

| 클래스 | 대상 |
| -- | -- |
| `.rcm-memo-toolbar` | 도구 막대 전체(`--sticky`: `toolbarSticky`) |
| `.rcm-memo-toolbar__items` | 단추 줄(`role="toolbar"`) |
| `.rcm-memo-btn` | 단추(눌림: `[aria-pressed='true']`) |
| `.rcm-selection-row`, `.rcm-selection-input`, `.rcm-selection-error` | 링크 줄·주소 입력·오류 |

색·간격은 `.rcm-memo`의 `--rcm-editor-*` 변수를 따릅니다.

## 환경

- `./memo`와 `.`은 모듈을 불러올 때 `window`·`document`를 건드리지 않습니다. Next.js 서버 렌더와 Expo DOM 컴포넌트(`'use dom'`)에서 그대로 import할 수 있고, 편집기는 마운트 뒤 클라이언트에서 만들어집니다(`immediatelyRender` 기본 `false`).
- tiptap 공식 패키지는 모두 **같은 패치 버전**이어야 합니다. 이 패키지는 peer와 확장 의존성을 정확한 한 버전(`TIPTAP_VERSION`, 현재 `3.35.2`)으로 고정하므로, 앱의 `@tiptap/*`도 모두 그 버전으로 고정하세요([tiptap 버전 맞추기](./tiptap-versions.md)).
- React 없이 쓰려면 `.`의 `createMemoExtensions(options)`와 `sanitizeMemoContent(json, schema)`를 `@tiptap/core` `Editor`에 넘깁니다.
