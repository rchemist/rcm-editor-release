# Changelog

이 파일은 `@rchemist/editor` 의 공개된 변경 이력을 기록합니다.

## [Unreleased]

## [0.13.3] - 2026-12-29

### Fixed

- 메모·노트 모드: iPhone/iPad에서 화면 위쪽의 글을 고르면 시스템 메뉴(오려두기·복사·붙여넣기)가 선택 메뉴를 덮어 단추를 누를 수 없던 문제를 고쳤습니다.

## [0.13.2] - 2026-12-28

### Fixed

- 노트 모드: 번호 목록의 10번부터 번호 뒤의 점이 아래로 접혀 다음 줄 번호와 겹치던 문제를 고쳤습니다. 긴 번호는 왼쪽으로 늘어나고 글의 자리는 그대로입니다. 안드로이드 실기 확인 안 함.

## [0.13.1] - 2026-12-28

### Fixed

- 노트 모드: 아이폰에서 보통 속도로 입력해도 엔터가 빠져 두 줄이 한 줄로 붙던 문제를 고쳤습니다. 한 글자만 있는 줄에서 엔터를 치고 곧바로 다음 글자를 칠 때 생겼습니다. 안드로이드 실기 확인 안 함(iOS 전용 수정).

## [0.13.0] - 2026-12-28

### Added

- 노트 모드: `pictureView`로 줄 사이의 사진을 호스트가 직접 그립니다(예: 손글씨 칸). 안에서 일어나는 누름·키·입력은 호스트의 것이고, 누르고 있는 동안 다른 기기의 변경은 기다립니다. `NoteHandle.refreshPictureViews`와 타입 `PictureView`·`PictureViewContext`도 추가했습니다. 저장 형식은 그대로라서, 이 옵션이 없는 앱과 이전 버전은 사진으로 보여 줍니다. 자세한 것은 `docs/note.md`의 "직접 그리는 사진"을 보세요.

### Fixed

- 노트 모드: 파일 카드의 긴 이름에서, 이름을 앞뒤로 나누는 자리에 있던 빈칸이 보이지 않던 문제를 고쳤습니다.

## [0.12.1] - 2026-12-27

### Fixed

- 노트 모드: 한글을 조합하던 중에 파일 고르기 같은 다른 화면이 앱을 덮었다가 돌아오면, 안드로이드에서 다음에 친 글자가 조합 중이던 글자를 바꿔 버리던 문제를 고쳤습니다. 페이지가 가려질 때 조합 중이면 조합을 끝내고, 커서와 포커스는 그대로 둡니다.

## [0.12.0] - 2026-12-27

### Added

- 노트 모드: 파일(PDF·녹음·동영상 등)을 한 줄짜리 카드 블록으로 담습니다. 편집기는 파일을 열거나 받거나 저장하지 않고, 호스트가 `onFiles`로 받아 `insert`로 넣고 `describeFile`로 모양을 정하며 `onOpenFile`로 누름을 받습니다. `NoteHandle.insertFiles`·`refreshFiles`도 추가했습니다. 저장 형식은 `docs/note.md`의 "문서 형식"을 보세요.
  - 이전 버전은 파일이 든 노트를 읽기 전용으로 열고 아무것도 쓰지 않습니다.

### Fixed

- 노트 모드: 한 기기가 표나 줄의 순서를 바꾸는 동안 다른 기기가 거기에 쓴 글이, 합쳐질 때 없어지던 경우를 줄였습니다. 옮겨 지나간 블록 중 큰 쪽은 그대로 두고 작은 쪽만 새로 저장합니다. 새로 저장되는 쪽에 다른 기기가 쓴 글은 여전히 없어질 수 있습니다.

## [0.11.1] - 2026-12-27

### Fixed

- 노트 모드: 칸 안에 사진이 있는 표를 지나 다른 블록을 옮기면 그 사진이 잘못된 모양으로 저장되어, 노트가 다음에 읽기 전용으로 열리던 문제를 고쳤습니다. 0.11.0에만 있던 문제입니다. 이미 그렇게 저장된 노트는 쓸 수 있게 열면서 바로잡습니다. 여러 기기가 따로 바로잡아도 사진은 하나입니다.
- 노트 모드: 사진이 든 표와 다른 표를 지나 블록을 옮기면, 화면에 없는 글자가 다른 칸에 저장되던 문제를 고쳤습니다.

## [0.11.0] - 2026-12-27

### Added

- 노트 모드: 표 칸 안에 사진이 들어갑니다. 고르거나 붙여 넣거나 끌어다 놓은 사진이 표 아래가 아니라 칸의 커서 자리에 들어가고, 칸 너비를 넘지 않습니다. 사진이 든 칸을 복사해 붙이면 사진도 따라갑니다.
  - 칸의 글에 embed로 저장합니다(`docs/note.md`의 "문서 형식"). 이전 버전은 이런 노트를 읽기 전용으로 열므로, 같은 문서를 읽는 다른 프로그램을 먼저 맞추세요.

### Fixed

- 노트 모드: 화살표로 표의 칸 사이를 지날 때 커서가 칸과 칸 사이에 서지 않습니다. 거기서 글자를 치면 칸이 하나 더 생기던 문제를 고쳤습니다.

## [0.10.0] - 2026-12-27

### Added

- 노트 모드: `onFilesRejected(files)`는 고르거나 붙여 넣거나 끌어다 놓은 파일 중 사진이 아니어서 받지 않은 것을 알립니다.

### Fixed

- 노트 모드: 기기가 종류를 알려 주지 않은 사진(예: Windows의 HEIC)을 말없이 버리지 않습니다. 확장자로 알아보고 그 종류를 붙여 `uploadImage`에 넘깁니다.

## [0.9.1] - 2026-12-27

### Fixed

- 노트 모드: `setMarks`가 `found: false`로 답한 직후에 글이 도착해도 `onMarksChange`가 `found: true`를 알립니다.
- 노트 모드: `onMarksChange`를 한글 조합 중에 부르지 않습니다.
- 노트 모드: 표시가 많은 긴 노트에서 글자를 칠 때 드는 시간을 줄였습니다. 고친 곳에 닿은 표시만 다시 그립니다.

## [0.9.0] - 2026-12-27

### Added

- 노트 모드: 댓글처럼 노트 밖에 두는 것의 자리를 글에 표시합니다. 문서에는 아무것도 쓰지 않습니다.
  - `selectionRange()`는 선택한 글을 Yjs 상대 위치로 돌려줍니다.
  - `setMarks(marks)`와 `marks`는 받은 자리에 표시를 그리고, `showMark(id)`는 그곳을 보여 줍니다.
  - `onMarkPress`는 표시를 누르면, `onMarksChange`는 글이 사라지거나 돌아왔을 때와 저장할 위치가 새로 생겼을 때 부릅니다.
- 노트 모드: 선택 메뉴의 항목을 `selectionMenuItems`로 정합니다. `readOnly: true`인 항목은 읽기 전용 노트에서도 나옵니다.

## [0.8.0] - 2026-12-27

### Added

- 노트 모드: `refreshImages(src)`는 늦게 도착한 그 사진만 다시 불러옵니다.

### Fixed

- 노트 모드: 열이 많은 표가 좁은 화면에서 눌리지 않고 표만 옆으로 밀립니다. 열의 최소 폭은 `--rcm-note-column-min`(기본 `6em`).
- 노트 모드: 주소는 받았지만 불러오지 못한 사진도 `refreshImages()`로 다시 불러옵니다.
- 노트 모드: 두 기기가 같은 줄을 동시에 고칠 때 잠시 쓰는 Yjs client id의 범위를 백만에서 보통 수억으로 넓혔습니다. 두 기기가 같은 id를 골라 글을 잃을 가능성을 줄입니다.
- 노트 모드: 글을 치자마자 붙여 넣거나 끌어다 놓은 뒤 실행 취소를 한 번 하면 붙인 것만 사라집니다. 앞뒤로 친 글은 남습니다.

## [0.7.0] - 2026-12-26

### Added

- 노트 모드: 찾은 곳 사이를 옮기는 `findNext(dir)`. `find(words)`와 함께 `{ at, count }`를 돌려줍니다. 지금 곳은 색이 다릅니다(`--rcm-note-found-current`).

### Fixed

- 노트 모드 붙여넣기: 칸 안에 문단이 있는 표(Word, Apple 메모, Pages, Google Docs)가 여러 표와 줄로 흩어지지 않습니다.
- 노트 모드 붙여넣기: `<br>`과 `<pre>`의 줄바꿈이 새 줄로 남습니다.
- 노트 모드 붙여넣기: 표의 칸에 여러 줄을 붙여도 표가 나뉘지 않습니다. 띄어쓰기로 이어 넣습니다.

## [0.6.0] - 2026-12-26

### Added

- 노트 모드: 자판 위 단추 줄의 링크 단추가 그 줄에 주소 입력을 엽니다. 휴대폰에서 링크를 넣고 고치고 지울 수 있습니다. 노트의 주소 입력은 `example.org`나 메일 주소처럼 `https://`·`mailto:` 없이 쳐도 받습니다. `KeyboardBar`의 선택 prop `link`.
- 노트 모드: 치거나 붙여 넣은 주소를 링크로 바꾸는 선택 옵션 `autoLink`(`links`와 함께). 안내: [docs/note.md](./docs/note.md).

### Fixed

- 노트 모드: 링크 주소를 치는 동안 다른 기기의 글이 도착해도 입력 줄이 닫히지 않습니다. 커서만 두고 링크를 고친 뒤 링크 전체가 선택되지 않습니다.
- 노트 모드: 실행 취소나 다시 실행으로 노트가 완전히 비어도 칠 수 있는 빈 줄이 보입니다. 그 줄은 무엇을 칠 때까지 문서에 쓰지 않습니다.

## [0.5.0] - 2026-12-26

### Added

- 노트 모드: 도구 막대를 앱이 준 요소(예: 머리줄) 안에 그리는 `toolbarContainer`.
- 막대 항목의 선택 필드 `className`과, 노트 메뉴의 모양 `rcm-bar-item--title`·`--heading`·`--bold`·`--italic`·`--danger`(색 `--rcm-editor-color-danger`). 기본 항목의 제목·소제목은 크게, 표 삭제는 빨갛게 보입니다.

### Changed

- 노트 모드: Word·한글 붙여넣기 정리 코드를 노트를 여는 동안이 아니라 연 뒤 한가할 때 받습니다. 그 전에 붙여 넣으면 바로 받아 정리합니다. 이 코드에서 tiptap을 뺐습니다.

### Fixed

- 자판 위 단추 줄(메모·노트)이 `resize` 이벤트 없이 화면 크기가 바뀐 뒤 옛 위치에 남지 않습니다. 줄이 나타날 때와 화면 크기가 바뀔 때 다시 잽니다.

## [0.4.0] - 2026-12-26

### Added

- 노트 모드 `@rchemist/editor/note`와 `@rchemist/editor/note.css`: Yjs 조각에 묶이는 평평한 노트 편집기 `<NoteEditor />`·`openNote()`. 줄(제목·소제목·글머리·번호·체크), 표, 호스트 ID 사진. 다른 기기의 변경은 입력하는 동안 보류하고, 모르는 내용은 복사본에서 읽기 전용으로 보여줍니다. 막대·선택 메뉴·붙여넣기 정리·업로드는 메모 모드와 같은 부품입니다. `yjs`·`y-prosemirror`는 이 서브패스만의 선택 peer입니다. 안내: [docs/note.md](./docs/note.md).
- 노트 막대의 묶음 메뉴 `noteBarMenu`와 기본 항목 `noteBarItems.format`·`noteBarItems.tableMenu`.
- 막대 항목(`MemoBarItem`)의 선택 필드 `title`(도움말)·`shortcut`(단축키 표시), 단추를 직접 그리는 `render`·`state`.
- npm 패키지에 `docs/`를 넣었습니다. README의 안내 링크가 설치본에서도 열립니다.

## [0.3.1] - 2026-12-17

### Fixed

- 메모 목록 항목에서 넣은 사진의 자리 표시가 사진이 들어갈 자리에 블록으로 보입니다. 목록 항목에는 사진이 들어갈 수 없어서 사진은 목록 밑(뒤에 항목이 더 있으면 항목 사이)에 들어갑니다. 자리 표시는 이전까지 커서 자리인 항목 안에 보였습니다. 그래서 사진이 올라가면 다른 곳에 나타났습니다. 같은 규칙으로 캡션 그림의 설명 글에서 넣은 사진은 자리 표시가 그림 밖, 사진이 들어갈 자리에 보입니다. 문단·빈 문서·소제목·인용에서는 이전과 같습니다.

## [0.3.0] - 2026-12-16

### Added

- 메모 모드: 본문 위에 놓이는 선택형 도구 막대. `<MemoEditor toolbar={false | 'auto' | 'always'} />`(기본 `false`, `'auto'`는 마우스 같은 정밀 포인터에서만), `toolbarItems`, `toolbarSticky`, `defaultMemoToolbarItems(labels)`. 안내: [docs/memo.md](./docs/memo.md).
- `memoBarItems`에 `bold`·`italic`·`underline`·`link`·`codeBlock`·`divider` 추가(`link`는 도구 막대가 있어야 동작). 라벨 `codeBlock`·`divider`·`toolbar` 추가.

## [0.2.1] - 2026-12-15

### Security

- `dompurify`를 `^3.5.1`로 올렸습니다(GHSA-hrxw-jjj6-2g2j, GHSA-qm7q-q8h9-jg8q: `SAFE_FOR_TEMPLATES` 우회). 이 패키지의 HTML 정책은 `SAFE_FOR_TEMPLATES`를 쓰지 않지만, 앱이 취약한 사본으로 해석되지 않도록 하한을 올렸습니다.

### Changed

- `@tiptap/core`·`@tiptap/pm`·`@tiptap/react` peer와 tiptap 확장 의존성을 모두 정확한 `3.35.2`로 고정했습니다(이전 `^3.32.1`). 앱의 `@tiptap/*`도 모두 `3.35.2`로 고정하세요. 안내: [docs/tiptap-versions.md](./docs/tiptap-versions.md).
- 찾기 패널의 이전·다음 단추와 Enter/Shift+Enter는 tiptap 3.35에서도 이전처럼 강조된 결과에서 바로 다음(이전) 결과로 이동합니다.

## [0.2.0] - 2026-12-15

### Added

- 메모 모드 서브패스 `@rchemist/editor/memo`: 도구 막대 없는 `<MemoEditor />`. 스키마는 문단·소제목(1단계)·인용·코드·평평한 목록·구분선·사진·링크 카드, 꾸밈은 굵게·기울임·밑줄·코드·링크(`http`·`https`·`mailto`)입니다. 스키마 밖 내용은 불러오기·붙여넣기에서 버립니다. Word형 UI·스키마 코드는 이 번들에 들어가지 않습니다. 안내: [docs/memo.md](./docs/memo.md).
- 선택 메뉴(굵게·기울임·밑줄·링크·블록 바꾸기, 터치 기기에서는 선택 영역 아래)와 화면 자판 위 단추 줄(`visualViewport` 추적, 단추 주입 가능).
- 사진 노드 `image`(메모): 설명 글을 노드의 인라인 내용으로 담고, 호스트 자원 ID `src`를 `resolveAsset`으로만 풀어 보입니다. `insertImage`, `replaceImageSrc`(임시 ID → 올린 자원) 명령.
- 링크 카드 노드 `linkCard`: 빈 줄에 붙여 넣은 주소를 카드로 넣고 `fetchLinkCard`로 채웁니다. 글을 고른 채 붙여 넣은 주소는 링크가 됩니다. `insertLinkCard`·`updateLinkCard`·`linkCardToLink`.
- 코어(`.`)에 `createMemoExtensions`, `sanitizeMemoContent`, `MemoImage`, `LinkCard`, `ReplaceImageSrc` 내보내기.
- 업로드: 결과에 `width`·`height`·`alt`를 담을 수 있고(스키마에 그 속성이 있으면 이미지에 기록), 자리 표시에 고른 사진 미리보기를 보이며(`upload.preview`, 기본 켬), `storage.upload.pendingCount()`와 `onPendingChange`, 실패 시 자리 표시를 바로 지우는 `upload.onFailure: 'remove'`를 추가했습니다.

### Changed

- 한 번에 고르거나 붙여 넣은 여러 파일이 끝난 순서가 아니라 고른 순서대로 문서에 들어갑니다.
- 업로드 중 자리 표시에 사진 미리보기가 보입니다(`features.upload.preview: false`로 이전 모양).

## [0.1.2] - 2026-10-30

### Fixed

- `RcmEditor`를 unmount하거나 `mountEditor().destroy()`를 호출할 때 이미지가 문서 src로 라이브 문서에 다시 그려지던 문제를 고쳤습니다. 이미지마다 `asset:` 요청 실패와 `net::ERR_UNKNOWN_URL_SCHEME` 콘솔 오류가 하나씩 나던 문제입니다(tiptap `EditorContent`가 unmount 때 노드뷰를 비우던 동작). destroy 전에 `setContent`로 문서를 비우는 우회는 더 이상 필요 없습니다.

## [0.1.1] - 2026-10-30

### Added

- 자산이 없는 이미지(`data-asset-state="missing"`)에 라벨(`그림 데이터 없음 · <sha 앞 8자>`)을 표시합니다. `features.image.missingAssetLabel`로 바꾸거나 빈 문자열로 끌 수 있고, 기본값은 `DEFAULT_MISSING_ASSET_LABEL`입니다.

### Fixed

- `getHTML()`(onChange·destroy 시 flush 포함)과 HTML 불러오기 검사가 이미지를 라이브 문서에서 만들지 않습니다. 브라우저가 `asset:` src를 불러오려다 `net::ERR_UNKNOWN_URL_SCHEME` 오류를 내던 문제를 고쳤습니다.
- 캡션 그림(`figure`)의 이미지를 선택한 채 글자를 입력하거나 Backspace·Delete·붙여넣기를 하면 키마다 빈 이미지(`src: null`)가 생기던 문제를 고쳤습니다. 이제 그림 전체가 바뀌거나 지워지고, 복사·끌기도 그림 전체를 대상으로 합니다.
- 자산이 없는 이미지가 보기 DOM에 원본 `asset:` src를 남기지 않습니다(이미지마다 콘솔 리소스 오류가 하나씩 나던 문제). 문서 JSON·HTML의 src는 그대로 유지됩니다.

## [0.1.0] - 2026-10-30

### Added

- 첫 공개 배포. tiptap v3 기반 React WYSIWYG 에디터 `RcmEditor`와 서브패스 `./react`·`./vanilla`·`./upload`·`./paste`·`./print`·`./listgrid`·`./docparser`·`./styles.css`.
- 표(병합·너비·테두리·셀 배경·세로 정렬), 이미지(크기·정렬·캡션·붙여넣기 업로드), 글꼴·pt 크기·색·줄간격, 정렬·들여쓰기·문단 간격, 목록, 찾기·바꾸기.
- Word·한글·웹 붙여넣기 정리, 쪽 나눔과 쪽 분할 미리보기, 서버 PDF 출력용 print HTML.
- 스키마 밖 HTML 보존(편집하지 않은 원본은 바이트 단위로 그대로 출력).
- `@rchemist/listgrid` 필드 슬롯 어댑터, docparser tiptap JSON 편집.
