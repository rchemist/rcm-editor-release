# 노트 모드 (`@rchemist/editor/note`)

Yjs 문서에 바로 묶이는 평평한 노트 편집기입니다. 줄(본문·제목·소제목·글머리·번호·체크)과 표, 사진만 담고, 여러 기기의 편집을 합칩니다. 도구 막대·자판 단추 줄·선택 메뉴·링크 입력·Word/한글/웹 붙여넣기 정리는 [메모 모드](./memo.md)와 같은 부품입니다.

tiptap `Editor` 없이 ProseMirror 위에서 동작합니다. 글자를 칠 때 React는 다시 그리지 않습니다(막대는 보여주는 상태가 바뀔 때만).

## 설치

```sh
npm i @rchemist/editor yjs y-prosemirror
```

`yjs`, `y-prosemirror`는 이 서브패스에만 필요한 선택 peer입니다. 앱과 편집기가 같은 사본을 써야 합니다. `y-prosemirror`의 peer인 `y-protocols`는 npm이 함께 설치합니다. peer를 자동으로 설치하지 않는 도구에서는 직접 추가하세요.

## 빠른 사용

```tsx
import '@rchemist/editor/note.css';
import { NoteEditor } from '@rchemist/editor/note';
import type { NoteHandle } from '@rchemist/editor/note';

const ref = useRef<NoteHandle>(null);

<NoteEditor
  ref={ref}
  body={ydoc.getXmlFragment('body')} // 저장·동기화는 호스트의 일입니다
  remote={{ peek, apply, subscribe }} // 다른 기기의 변경(아래)
  resolveAsset={(id) => objectUrl(id)}
  uploadImage={async (file) => ({ src: await storeBytes(file) })}
/>;
```

`body`가 바뀌면 다른 노트를 엽니다. `remote`, `links`, `editorProps`, 사진 자리에 보이는 문구는 노트를 열 때 읽고, `uploadImage`·`resolveAsset`·`isImageSrc`·`onFilesRejected`는 열 때 있었는지만 봅니다. 콜백은 부를 때마다 최신 것을 씁니다. React 없이 쓰려면 `openNote(element, body, options)`가 같은 `NoteHandle`을 돌려줍니다.

`note.css`는 `styles.css`와 별개입니다. 색·글꼴은 `--rcm-editor-*` 변수로 바꿉니다. 번호 목록의 세 자리 번호는 본문 왼쪽 밖으로 약 12px 나가므로, 노트 왼쪽에 그만큼 여백을 두세요.

## 문서 형식

| 요소 | 속성 |
| --- | --- |
| `line` | `kind`(`body`·`title`·`heading`·`bullet`·`number`·`check`), `indent`(0–8, 숫자), `checked`(불리언) |
| `table` / `table_row` / `table_cell`·`table_header` | 칸은 `colspan`·`rowspan`·`colwidth` |
| `image` | `src`(호스트의 ID), `alt` |
| `file` | `src`(호스트의 ID), `name`, `type`, `size`(바이트 수의 10진 문자열, 없으면 빈 문자열). 자식이 없습니다 |

칸의 글은 `Y.XmlText` 하나입니다. 칸 안의 사진은 요소가 아니라 그 글 안의 embed `{ image: { src, alt } }`이고(두 값 모두 문자열, 다른 키 없음) 길이 1을 차지합니다. 줄에는 오지 않습니다. 문서에서 사진을 찾는 코드는 `image` 요소와 함께 칸 글의 `toDelta()`에서 문자열이 아닌 조각도 봐야 합니다. `Y.XmlText.toString()`에는 사진이 나오지 않습니다. 편집기의 문서(`view.state.doc`)에서는 `cell_image` 노드입니다. 0.11.0보다 이전 버전은 이런 노트를 읽기 전용으로 엽니다.

꾸밈은 `strong`, `em`입니다. 목록을 감싸는 요소와 제목 요소가 없습니다. 첫 줄이 제목으로 보입니다. 줄의 모양을 바꿔도 요소는 그대로라서, 그 사이 다른 기기가 친 글이 남습니다. 노트 앱이 지금 쓰는 편집 모듈의 문서와 요소·속성·값 타입이 같아 변환 없이 서로 엽니다.

## 병합

- 다른 기기의 변경은 입력하는 동안 기다렸다가, 마지막 입력 0.5초 뒤(조합이 아니면 늦어도 3초) 보여줍니다. 조합을 연 채 2초 쉬면 그때 보여줍니다. 커서 줄이 아닌 곳의 변경은 조합을 깨지 않습니다.
- 그동안 커서 줄에 다른 기기의 글이 대기하면, 여기서 치는 글은 잠시 더 낮은 Yjs client id로 적습니다. 그래야 치던 단어가 갈라지지 않습니다. 적용 뒤와 `destroy()`에서 원래 id로 돌아갑니다. **문서의 `clientID`가 하나로 고정된다고 가정하지 마세요.**
- 이 버전이 모르는 내용(요소·속성·값·꾸밈)이 있으면 복사본에서 읽기 전용으로 보여주고, 문서에는 아무것도 쓰지 않습니다. 열 때와 도착할 때 모두 검사합니다.
- 여는 것만으로는 아무것도 쓰지 않습니다. 예외 하나: 0.11.0이 칸 안의 사진을 `cell_image` 요소로 잘못 저장한 노트는 쓸 수 있게 열거나 그런 변경이 도착할 때 embed로 바로잡아 적습니다(실행 취소에 들어가지 않고, 문서의 `update` 이벤트로 나갑니다). 읽기 전용이면 보여 주기만 합니다. `inspect()`는 이 모양을 문제로 세지 않습니다. 실행 취소는 자기 편집만 되돌립니다.

`remote`(선택):

```ts
interface Remote {
  peek(): Y.Doc | undefined; // apply() 뒤의 문서를 떼어낸 복사본으로. 대기 중인 것이 없으면 undefined
  apply(): void; // 문서를 최신으로
  subscribe?(listener: () => void): () => void; // 변경이 도착할 때마다
}
```

`remote` 없이 쓰면 `note.receive(update)`로 Yjs 업데이트를 넘깁니다. **열려 있는 편집기의 Y.Doc에 원격 업데이트를 직접 적용하지 마세요.**

## NoteHandle

| 멤버 | 설명 |
| --- | --- |
| `view` | ProseMirror `EditorView` |
| `readOnly` | 읽기 전용이 된 이유(`Problem[]`) 또는 `null` |
| `held`, `flush()` | 대기 중인 도착 수, 지금 적용(조합 중이 아니고, `pictureView` 안에서 누르고 있지 않을 때). 닫기 전에 부릅니다 |
| `receive(update)`, `remoteArrived()` | `remote` 없이 넣기, 도착 알림 |
| `find(words)` | 단어를 표시하고 첫 곳을 보여 줍니다. `{ at, count }`(지금 몇 번째인지, 모두 몇 곳인지. 없으면 0)를 돌려줍니다. 빈 배열이면 찾기를 끝냅니다 |
| `findNext(dir)` | 다음(`1`, 기본)이나 이전(`-1`) 곳을 보여 주고 `{ at, count }`를 돌려줍니다. 끝에서 처음으로 돕니다. 커서와 초점은 그대로입니다. 지금 곳의 색은 `--rcm-note-found-current` |
| `addPhotos(files)`, `pendingUploads()`, `whenUploadsSettled()` | 사진 |
| `refreshImages(src?)` | 기기에 없던 사진이 도착했을 때. 아직 보이지 않는 사진만 다시 불러오고, `src`를 주면 그 사진만 불러옵니다. 문서, 커서, 조합은 건드리지 않습니다 |
| `insertFiles(files)` | 커서가 있는 최상위 블록 아래에 파일 카드들을 순서대로 넣고, 다음 블록이 줄이 아니면 줄 하나를 더합니다. 한 번의 실행 취소 단계입니다. 조합 중에는 선택을 옮기지 않습니다. 빈 목록·읽기 전용·닫힌 노트이거나 `src`가 없는 파일이 하나라도 있으면 `false`를 돌려주고 아무것도 쓰지 않습니다 |
| `refreshFiles(src?)` | `describeFile`을 다시 물어 카드 모양을 갱신합니다. `src`를 주면 그 카드만 갱신합니다. 문서에는 쓰지 않습니다 |
| `refreshPictureViews(src?)` | `pictureView`를 다시 물어봅니다. 이미 호스트가 그린 블록에는 `update(src)`를 부르고, `false`면 새로 묻습니다. 사진으로 보이던 블록은 `pictureView`에 묻습니다. `src`를 주면 그 블록만입니다. 문서에는 쓰지 않습니다 |
| `imageSources()` | 노트의 사진 `src` 목록(표 칸 안 포함) |
| `selectionRange()`, `setMarks(marks)`, `showMark(id)` | 글의 자리와 표시. 아래 "댓글 자리" |
| `focusEnd()`, `destroy()` | |

## 옵션

| 옵션 | 설명 |
| --- | --- |
| `readOnly` | 보여주기만 하고 절대 쓰지 않습니다(최근 삭제 노트) |
| `isReadOnly()` | 원격 적용 뒤마다 묻습니다 |
| `resolveAsset(src)` | 사진 주소. 주면 **모든** `src`가 여기를 거치고, 없으면 `null`·`undefined`를 돌려주고 나중에 `refreshImages()` |
| `uploadImage(file, ctx)` | 고르기·붙여넣기·끌어다 놓기. 커서가 표 칸에 있으면 사진이 그 자리에, 줄에 있으면 그 줄 아래에 들어갑니다. 없으면 파일을 무시합니다(data 주소가 노트에 들어가지 않게). `file.type`은 늘 `image/`로 시작합니다. 기기가 종류를 알려 주지 않은 파일(빈 값, `application/octet-stream`. 예: Windows의 HEIC)은 이름의 확장자로 사진인지 보고, 그 종류를 붙여 넘깁니다 |
| `onFilesRejected(files)` | 고르기·붙여넣기·끌어다 놓기로 들어온 파일 중 사진이 아니어서 받지 않은 것. 함께 온 사진은 올라갑니다. 글과 함께 붙여 넣어 글만 들어갈 때와 `uploadImage`가 없을 때는 부르지 않습니다. 주면 사진이 아닌 파일을 노트에 끌어다 놓아도 브라우저가 그 파일을 열지 않습니다. `onFiles`가 있으면 붙여넣기·끌어다 놓기에서는 부르지 않습니다 |
| `onFiles(files, insert)` | 붙여넣거나 끌어다 놓은 파일 중 사진이 아닌 것(`uploadImage`가 없으면 사진도 포함). `insert(files)`는 나중에 불러도 떨어뜨린 블록 아래에 넣습니다. 그사이 그 블록이 지워졌으면 있던 자리에 넣고, 그사이 글을 썼으면 커서를 옮기지 않습니다. Finder에서 복사한 파일은 이름이 `text/plain`으로 함께 오는데, 그 경우 파일만 받고 글은 버립니다. `addPhotos`로 들어온 파일은 여기로 가지 않고 `onFilesRejected`로 갑니다 |
| `describeFile(file)` | 파일 카드의 모양: `icon`, `detail`, `progress`(0–1), `state: 'missing'`. 없으면 기본 아이콘과 `size`를 B·KB·MB·GB로 보여줍니다. `detail`은 카드 너비의 35%까지 보이고 나머지는 줄임표가 됩니다. `refreshFiles()`로 다시 물어봅니다 |
| `onOpenFile(file)` | 파일 카드를 누르거나 선택한 카드에서 Enter를 눌렀을 때. 읽기 전용 노트에서도 됩니다. 주면 카드가 `role="button"`이 되고 읽기 전용에서는 Tab으로 닿습니다 |
| `pictureView(src, at)` | 줄 사이의 사진(최상위 `image` 블록)을 호스트가 직접 그립니다. 예: 손글씨 칸. `null`을 돌려주면 평소처럼 사진으로 보입니다. 아래 "직접 그리는 사진" |
| `onImage(src)` | 노트에 없던 사진이 이 기기에서 들어올 때(올리기, 다른 노트에서 복사해 붙이기, 실행 취소·다시 실행). 같은 `src`로 여러 번 불릴 수 있습니다. 다른 기기에서 온 사진에는 부르지 않습니다 |
| `isImageSrc(src)` | 붙여 넣은 HTML에서 남길 사진(기본: 주소·경로가 아닌 ID) |
| `links` | 링크 허용(기본 끔). 노트 앱의 이전 편집 모듈은 `link` 꾸밈을 몰라 링크가 든 노트를 읽기 전용으로 엽니다 |
| `autoLink` | `links`와 함께 켭니다(기본 끔, 노트를 열 때 읽습니다). 주소 뒤에 띄어쓰기나 줄바꿈을 치거나 주소를 붙여 넣으면 링크가 됩니다. 아래 "자동 링크" |
| `onMarkPress(ids, rect)`, `onMarksChange(changed)` | 아래 "댓글 자리" |
| `onState`, `onReadOnly`, `onApplied`, `onUploadError`, `onPendingUploadsChange` | 알림 |
| `clock`, `android`, `props` | 테스트·환경 |

`<NoteEditor>`에는 더해 `labels`, `toolbar`(`'auto'` 기본: 마우스에서) · `toolbarItems` · `toolbarSticky` · `toolbarContainer`, `keyboardBar`(`'auto'` 기본: 터치에서) · `keyboardBarItems`, `selectionMenu`, `selectionMenuItems`, `marks`, `find`, `editorProps`, `onNote`, `className`, `minHeight`가 있습니다.

## 막대와 단추

`noteToolbarItems(labels)`, `noteKeyboardItems(labels)`, `noteSelectionItems(labels)`와 `noteBarItems.*`로 구성합니다. 항목은 메모 모드의 `MemoBarItem`과 같은 모양이고, `isHidden`으로 숨깁니다. 기본 막대는 글 모양 메뉴(`format`: 제목·소제목·본문·굵게·기울임·글머리·번호)·체크·표(표 안에서는 행·열 메뉴 `tableMenu`)·사진·들여쓰기·실행 취소입니다. 링크 단추는 `links`를 켜야 보이며 입력 줄은 누른 막대(도구 막대, 자판 단추 줄, 선택 메뉴)에 열립니다. 주소는 자동 링크와 같은 규칙으로 받아서 `example.org`나 메일 주소도 됩니다. 닫으면 커서와 선택이 제자리로 돌아옵니다.

여러 항목을 단추 하나로 묶으려면 `noteBarMenu`를 씁니다. 도구 막대와 자판 단추 줄 모두에 넣을 수 있습니다.

```tsx
const l = resolveNoteLabels(myLabels);

<NoteEditor
  body={body}
  toolbarItems={[
    noteBarMenu({
      id: 'style',
      label: l.format,
      icon: <StyleIcon />,
      items: [noteBarItems.title(l), noteBarItems.heading(l), noteBarItems.body(l)],
      value: (note) => styleNameOf(note), // 선택: 여는 단추에 보일 현재 값
    }),
    { ...noteBarItems.undo(l), title: '되돌리기' },
  ]}
/>;
```

- 누르면 초점이 노트에 남아 화면 자판이 닫히지 않습니다. 키보드로는 Enter·Space·↓로 열고, ↑·↓·Home·End로 옮기고, Esc로 닫습니다. 다른 곳을 누르거나 글을 치면 닫힙니다.
- `isActive`가 있는 항목은 켜졌을 때 표시됩니다. 안의 항목이 모두 숨으면 단추도 숨습니다.
- 항목의 `title`은 도움말(기본값 `label`), `shortcut`은 `Shift-Mod-t` 같은 ProseMirror 키 이름입니다. 도움말과 메뉴에 그 기기의 표기(`⇧⌘T`, `Ctrl+Shift+T`)로 보여주기만 하고 키를 묶지는 않습니다. 기본 항목에는 들어 있습니다.
- 항목의 `className`은 막대의 단추와 메뉴의 항목에 붙습니다. `rcm-bar-item--title`·`--heading`·`--bold`·`--italic`·`--danger`가 준비돼 있고 기본 항목이 씁니다(제목은 크게, 표 삭제는 `--rcm-editor-color-danger` 색). 예: `{ ...noteBarItems.deleteRow(l), className: 'rcm-bar-item--danger' }`.
- 테스트 ID는 막대의 `rcm-toolbar-<id>`·`rcm-bar-<id>`이고, 열린 메뉴는 뒤에 `-menu`가 붙습니다.

도구 막대를 앱의 머리줄처럼 노트 밖에 두려면 `toolbarContainer`에 요소를 줍니다. 동작은 노트 위에 있을 때와 같고, 읽기 전용이면 사라집니다. `null`은 요소가 아직 없다는 뜻이라 막대를 그리지 않고, 주지 않으면(`undefined`) 노트 위에 그립니다. 막대의 바깥 여백·밑줄·배경은 없앱니다. 머리줄에 `overflow: hidden`을 주면 메뉴가 잘립니다.

```tsx
const [header, setHeader] = useState<HTMLElement | null>(null);

<header ref={setHeader} />
<NoteEditor body={body} toolbarContainer={header} />
```

단축키: `⌘/Ctrl+B·I`, `⇧⌘T`(제목)·`H`(소제목)·`B`(본문)·`7`(글머리)·`9`(번호)·`L`(체크)·`U`(체크 표시), `⌥⌘T`(표)·방향키(행·열), `⌘[`·`]`(들여쓰기), Tab, `⇧⌘A`(사진). 줄 처음의 `- `, `1. `, `[] `는 목록이 됩니다.

## 자동 링크

`links`와 `autoLink`를 켜면 `http`·`https` 주소, 메일 주소, `www.`나 흔한 도메인(`.com`, `.kr`, `.io` 등)으로 된 주소가 링크가 됩니다. 스킴이 없으면 `https://`나 `mailto:`를 붙인 주소로 연결하고 글은 바꾸지 않습니다.

- 주소 뒤의 조사와 문장 부호는 넣지 않습니다(`https://example.com에서`, `example.com/a.`). `/` 뒤의 한글은 주소로 봅니다(`/문서/목록`). 그 뒤에 붙은 조사는 가려내지 못합니다.
- 바로 뒤의 실행 취소 한 번은 링크만 풉니다. 그렇게 풀었거나 링크 제거로 푼 주소는 노트가 열려 있는 동안 다시 링크로 바꾸지 않습니다.
- 조합 중에는 기다렸다가 끝난 뒤 바꿉니다.
- 다른 기기에서 온 글, 열 때 이미 있던 글, 노트에서 복사해 붙인 글은 건드리지 않습니다.

## 댓글 자리

댓글처럼 노트 밖에 저장하는 것이 어느 글에 달렸는지 표시합니다. 문서에 쓰지 않고, 실행 취소 단계도 만들지 않습니다. 읽기 전용 노트에서도 됩니다.

```tsx
const comment: NoteSelectionItem = {
  id: 'comment',
  label: '댓글',
  icon: <CommentIcon />,
  readOnly: true, // 읽기 전용 노트의 메뉴에도
  run(note) {
    const range = note.selectionRange(); // { from, to, text } 또는 null
    if (range) startComment(range);
  },
};

<NoteEditor
  body={body}
  selectionMenuItems={[...noteSelectionItems(l), comment]} // 기본 항목을 대신합니다
  marks={comments} // { id, from, to }[]
  onMarksChange={(changed) => changed.forEach(store)}
  onMarkPress={(ids, rect) => openComment(ids[0], rect)}
/>;
```

- `from`과 `to`는 `Y.encodeRelativePosition`으로 적은 `Uint8Array`입니다. 첫 글자와 마지막 글자에 붙어 있어서, 앞뒤에 바로 이어 친 글은 들어가지 않습니다. 글이 선택되지 않았으면(사진, 표의 칸들, 빈 선택) `null`입니다.
- `setMarks(marks)`는 앞의 표시를 모두 대신하고 `{ id, found }[]`를 돌려줍니다. 두 위치 사이에 글이 남아 있지 않으면 `found`가 `false`이고 그리지 않습니다.
- **`onMarksChange`가 준 `from`과 `to`를 저장하세요.** 줄을 나누거나 합치거나 실행 취소하면 글자가 문서에 새로 적혀, 앞의 위치로는 다른 기기에서나 노트를 다시 열었을 때 찾지 못합니다. 고친 기기에서만 새 위치를 알립니다. 글이 사라지거나 돌아온 것은 모든 기기에서 `found`로 알립니다. 표시보다 늦게 도착한 글도 `found: true`로 알립니다. 입력이 0.5초 쉰 뒤와 노트를 닫을 때 부르고, 조합 중에는 기다립니다. 저장하기 전의 위치를 다시 넘겨도 표시는 그대로입니다.
- 글을 잘라 다른 곳에 붙이거나 끌어다 옮기면 표시는 따라가지 않습니다.
- `onMarkPress(ids, rect)`는 표시된 글을 누를 때 부릅니다. 겹쳤으면 안쪽부터입니다. 커서는 평소처럼 누른 곳으로 갑니다.
- `showMark(id)`는 그 표시를 화면에 보이게 하고 `rcm-note-mark-current` 클래스를 붙입니다. 커서와 초점은 그대로입니다. `null`이면 끝냅니다. 보여 줄 것이 없으면 `false`를 돌려줍니다.
- 모양은 `.rcm-note-mark`(`data-mark`에 id)와 `--rcm-note-mark-line`, `--rcm-note-mark-bg`, `--rcm-note-mark-current-bg`로 바꿉니다.
- 선택 메뉴의 항목은 `render`를 쓰지 않습니다.

## 직접 그리는 사진

```ts
pictureView: (src, at) => {
  if (!isStrip(src)) return null; // 사진으로
  const strip = makeStrip(src, { readOnly: at.readOnly });
  return {
    dom: strip.element,
    update: (next) => strip.tryShow(next), // 같은 것의 새 내용일 때만 true
    open: () => strip.openLarge(), // 선택한 블록에서 Enter. 없어도 됩니다
    setReadOnly: (on) => strip.setReadOnly(on),
    destroy: () => strip.close(),
  };
};
```

- 저장 형식은 `image` 그대로입니다. 이 옵션이 없는 앱과 이전 버전은 사진으로 보여 줍니다. 표 칸 안의 사진은 묻지 않습니다.
- 콜백을 줄지는 노트를 열 때 정합니다. 그 뒤에 답이 달라지면 `refreshPictureViews()`를 부릅니다.
- 안에서 일어나는 누름, 키, 입력, 포커스는 모두 호스트의 것입니다. 편집기는 거기서 끌기를 시작하지 않습니다. 그 위에 끌어다 놓은 것만 편집기가 받아 블록 아래에 넣습니다.
- `at.select()`는 블록을 선택하고, `at.remove()`는 한 번의 실행 취소 단계로 지웁니다. 쓸 수 없는 노트에서 `remove()`는 아무것도 하지 않습니다.
- **`update(src)`는 호스트에게 같은 것일 때만 `true`를 돌려주세요.** 블록이 생기거나 없어지면 편집기가 이웃 블록의 `src`로도 묻습니다. `false`면 그 블록을 새로 그립니다.
- **블록마다 `dom`을 따로 만드세요.** 복사한 블록은 `src`가 같습니다. `destroy()`는 새 블록을 그린 뒤에 불릴 수 있습니다.
- 안에서 누르고 있는 동안 다른 기기의 변경은 기다립니다. **그동안 호스트도 노트에 쓰지 마세요.** 획이 끝난 뒤에 쓰세요.
- 터치나 펜으로 긋는 칸에는 호스트가 `touch-action: none`을 주고, `touchstart`에서 `preventDefault()`를 부르세요(`passive: false`). 스크롤이나 길게 누르기가 획을 끊지 않게 합니다.
- 모양은 `.picture-view`(편집기가 감싼 요소)로 바꿉니다. 선택하면 `ProseMirror-selectednode`가 붙습니다.

## 표

열이 좁은 화면에 다 들어가지 않으면 표만 옆으로 밀립니다. 열의 최소 폭은 `--rcm-note-column-min`(기본 `6em`)으로 바꿉니다.

## 붙여넣기

다른 앱의 HTML은 노트의 줄로 바꿉니다. `<br>`과, `<pre>`처럼 공백을 살리는 글의 줄바꿈은 새 줄이 됩니다. 표의 칸은 글 한 줄만 담으므로 칸 안의 문단과 줄바꿈은 띄어쓰기로 잇습니다. 표 안에 표가 있거나 한 칸짜리 표에 여러 줄이 있으면 화면 배치용으로 보고 줄로 풉니다. 표의 칸에 붙인 글은 한 줄로 잇습니다.

## 남는 손실

줄 합치기·나누기는 이 형식에서 지우고 새로 넣는 것이라, 그 사이 다른 기기가 그 줄에 친 글은 사라지거나 겹칠 수 있습니다. 표는 두 기기가 모양을 바꾸면 커서가 들어갈 때까지 행 길이가 다를 수 있습니다.
