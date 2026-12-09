/**
 * B站图片评论页面脚本：由 src/media/image-comment.mjs 通过 agent-browser
 * 注入已登录页面执行，不要单独运行。
 *
 * 执行：await window.postBiliImageComment({ text, imageBase64, imageName, imageType })
 * 返回 { ok, rpid, link, state, text, image, has_image, picture_count, pictures }。
 * 失败会 throw。
 *
 * B站网页评论请求带 b_wet / x-bili-metadata-gaia-bin 等浏览器风控 token，
 * 纯 API 图片评论会被隐藏，因此图片评论走浏览器页面。
 */
(function installPostBiliImageComment() {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function deepQueryAll(root, selector, out = []) {
    if (!root) return out;
    for (const el of root.querySelectorAll(selector)) out.push(el);
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) deepQueryAll(el.shadowRoot, selector, out);
    }
    return out;
  }

  function deepQuery(root, selector) {
    return deepQueryAll(root, selector)[0] || null;
  }

  function visible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findCommentHost() {
    // 视频页：#commentapp 里的 bili-comments；动态/opus：.bili-comment-container 里的 bili-comments。
    return document.querySelector('#commentapp bili-comments')
      || document.querySelector('.bili-comment-container bili-comments')
      || document.querySelector('bili-comments');
  }

  function findCommentBox(host) {
    const boxes = deepQueryAll(host.shadowRoot, 'bili-comment-box');
    return boxes.find((box) => {
      const editor = deepQuery(box.shadowRoot, '.brt-editor');
      return visible(editor);
    }) || boxes[0] || null;
  }

  async function activateBox(box) {
    if (!box?.shadowRoot) throw new Error('评论区组件尚未加载');
    // 动态页的评论框在 header shadow 里，初始 footer 是 hidden 的；点一下编辑区激活。
    const editorArea = box.shadowRoot.querySelector('#editor')
      || box.shadowRoot.querySelector('bili-comment-rich-textarea');
    if (editorArea) editorArea.click();
    await sleep(600);
    const editor = deepQuery(box.shadowRoot, '.brt-editor');
    if (!editor) throw new Error('找不到评论输入框（.brt-editor）');
    editor.click();
    await sleep(300);
    return editor;
  }

  function setEditorText(editor, text) {
    editor.focus();
    try {
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, text);
    } catch {
      // Fall through to the DOM fallback below.
    }
    if ((editor.textContent || '').trim() !== text) {
      editor.textContent = text;
      for (const type of ['beforeinput', 'input', 'keyup']) {
        try {
          if (type === 'keyup') {
            editor.dispatchEvent(new KeyboardEvent(type, { bubbles: true, key: 'a' }));
          } else {
            editor.dispatchEvent(new InputEvent(type, {
              bubbles: true,
              inputType: 'insertText',
              data: text,
            }));
          }
        } catch {
          // Ignore event-constructor differences in older browsers.
        }
      }
    }
  }

  async function base64ToFile({ imageBase64, imageName, imageType }) {
    if (!imageBase64) throw new Error('需要 imageBase64');
    const clean = String(imageBase64).replace(/^data:[^,]+,/, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: imageType || 'image/png' });
    return new File([blob], imageName || 'image.png', {
      type: imageType || 'image/png',
    });
  }

  function findImageButton(box) {
    const buttons = [...(box.shadowRoot?.querySelectorAll('#footer button.tool-btn') || [])];
    // Prefer the button carrying the image icon; fall back to the known third slot.
    return buttons.find((button) => /image_line|image/i.test(button.innerHTML || ''))
      || buttons[2]
      || null;
  }

  async function captureFileInput(box, imageButton) {
    let captured = null;
    const originalClick = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function patchedClick(...args) {
      if (this.type === 'file') {
        captured = this;
        return;
      }
      return originalClick.apply(this, args);
    };
    try {
      imageButton.click();
      await sleep(500);
    } finally {
      HTMLInputElement.prototype.click = originalClick;
    }
    if (!captured) {
      const upload = deepQuery(box.shadowRoot, 'bili-comment-pictures-upload');
      captured = deepQuery(upload?.shadowRoot, 'input[type=file]')
        || deepQuery(box.shadowRoot, 'input[type=file]');
    }
    if (!captured) throw new Error('没有捕获到图片 file input；浏览器可能使用系统文件选择器，请改用 agent browser 的上传文件能力');
    return captured;
  }

  function assignFile(input, file) {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function previewUrl(value) {
    const text = String(value || '').trim();
    const match = text.match(/^url\((['"]?)(.*)\1\)$/i);
    return match ? match[2].trim() : text;
  }

  function isUploadedPreviewUrl(value) {
    const src = String(value || '').trim();
    if (!src || /^blob:/i.test(src)) return false;
    // Some video-page builds keep the local data: URL preview after the
    // upload_bfs response; upload success is verified separately below.
    return /^data:image\//i.test(src) || /(?:new_dyn|\/bfs\/|hdslb\.com\/bfs)/i.test(src);
  }

  async function waitForUpload(box, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const upload = deepQuery(box.shadowRoot, 'bili-comment-pictures-upload');
      const shadow = upload?.shadowRoot;
      if (shadow) {
        const images = [...shadow.querySelectorAll('img')];
        if (images.some((img) => isUploadedPreviewUrl(img.currentSrc || img.src))) return true;
        // Some versions render the preview as a background image instead of
        // an <img>. Accept data/BFS previews; blob previews are rejected, and
        // upload_bfs success is verified before this check.
        const elements = [...shadow.querySelectorAll('*')];
        if (elements.some((el) => isUploadedPreviewUrl(previewUrl(getComputedStyle(el).backgroundImage)))) return true;
      }
      await sleep(300);
    }
    return false;
  }

  async function waitForUploadRequests(requests, { timeoutMs, settleMs = 1200 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let lastCount = -1;
    let lastChange = Date.now();
    while (Date.now() < deadline) {
      if (requests.length !== lastCount) {
        lastCount = requests.length;
        lastChange = Date.now();
      }
      const allDone = requests.length > 0 && requests.every((item) => item.json !== null);
      const success = requests.some(
        (item) => item.json && item.json.code === 0
          && (item.json.data?.image_url || item.json.data?.url),
      );
      if (allDone && success && Date.now() - lastChange >= settleMs) return requests;
      if (allDone && !success && Date.now() - lastChange >= 500) {
        const failed = requests.find((item) => item.json && item.json.code !== 0)?.json;
        throw new Error(`图片上传失败：${failed?.code ?? 'unknown'} ${failed?.message || ''}`.trim());
      }
      await sleep(200);
    }
    throw new Error('图片上传未完成（等待 upload_bfs 超时）');
  }

  function isPictureEntry(picture) {
    if (typeof picture === 'string') return picture.trim().length > 0;
    if (!picture || typeof picture !== 'object') return false;
    const url = picture.img_src || picture.url;
    return typeof url === 'string' && url.trim().length > 0;
  }

  function parsePictureList(value) {
    if (Array.isArray(value)) return value.filter(isPictureEntry);
    if (typeof value !== 'string') return [];
    const text = value.trim();
    if (!text || text === '[]') return [];
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed.filter(isPictureEntry) : [];
    } catch {
      return [];
    }
  }

  function extractCommentPictures(body) {
    if (body === null || body === undefined) return null;
    try {
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        return body.has('pictures') ? parsePictureList(body.get('pictures')) : [];
      }
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
        return body.has('pictures') ? parsePictureList(body.get('pictures')) : [];
      }
      if (typeof body === 'string') {
        const text = body.trim();
        if (text.startsWith('{')) {
          const parsed = JSON.parse(text);
          return Object.prototype.hasOwnProperty.call(parsed, 'pictures') ? parsePictureList(parsed.pictures) : [];
        }
        const params = new URLSearchParams(text);
        return params.has('pictures') ? parsePictureList(params.get('pictures')) : [];
      }
    } catch {
      // Body shape is not inspectable; the caller blocks null.
      return null;
    }
    return null;
  }

  async function waitForPublishedComment(host, text, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const renderers = deepQueryAll(host.shadowRoot, 'bili-comment-renderer');
      if (renderers.some((el) => (el.shadowRoot?.innerText || el.innerText || '').includes(text))) {
        return true;
      }
      await sleep(300);
    }
    return false;
  }

  async function waitForRpid(timeoutMs) {
    // Capture fetch and XHR around submit; either transport can be used by the
    // page. The caller still has a DOM-success fallback.
    const originalFetch = window.fetch;
    const OriginalXHR = window.XMLHttpRequest;
    const originalOpen = OriginalXHR.prototype.open;
    const originalSend = OriginalXHR.prototype.send;
    let captured = null;
    let blocked = null;
    let requestPictures = [];
    window.fetch = async function patchedFetch(...args) {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      const isReplyAdd = String(url).includes('/x/v2/reply/add');
      if (isReplyAdd) {
        const body = args[1]?.body;
        const pictures = extractCommentPictures(body);
        if (pictures === null || pictures.length === 0) {
          // Never publish a text-only comment when the caller asked for an
          // image comment. Unknown/unparseable bodies are blocked too.
          blocked = new Error('评论请求没有 pictures，已阻止发布（图片没有挂到评论上）');
          throw blocked;
        }
        requestPictures = pictures;
      }
      const response = await originalFetch.apply(this, args);
      try {
        if (isReplyAdd) {
          response.clone().json().then((json) => { captured = json; }).catch(() => {});
        }
      } catch {
        // Ignore response-inspection errors; the DOM fallback still applies.
      }
      return response;
    };
    OriginalXHR.prototype.open = function patchedOpen(method, url, ...rest) {
      this.__biliCommentUrl = String(url || '');
      return originalOpen.call(this, method, url, ...rest);
    };
    OriginalXHR.prototype.send = function patchedSend(...args) {
      const isReplyAdd = String(this.__biliCommentUrl || '').includes('/x/v2/reply/add');
      if (isReplyAdd) {
        const pictures = extractCommentPictures(args[0]);
        if (pictures === null || pictures.length === 0) {
          blocked = new Error('评论请求没有 pictures，已阻止发布（图片没有挂到评论上）');
          throw blocked;
        }
        requestPictures = pictures;
      }
      try {
        this.addEventListener('load', () => {
          if (isReplyAdd) {
            try { captured = JSON.parse(this.responseText); } catch { /* ignore */ }
          }
        });
      } catch {
        // Ignore listener failures.
      }
      return originalSend.apply(this, args);
    };
    return {
      restore: () => {
        window.fetch = originalFetch;
        OriginalXHR.prototype.open = originalOpen;
        OriginalXHR.prototype.send = originalSend;
      },
      wait: async () => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline && !captured) {
          if (blocked && !captured) throw blocked;
          await sleep(250);
        }
        if (blocked && !captured) throw blocked;
        return { json: captured, requestPictures };
      },
    };
  }

  window.postBiliImageComment = async function postBiliImageComment({
    text,
    imageBase64,
    imageName = 'image.png',
    imageType = 'image/png',
    timeoutMs = 120_000,
  } = {}) {
    const content = String(text ?? '').trim();
    if (!content) throw new Error('text 不能为空');
    if (!imageBase64) throw new Error('需要 imageBase64');

    let comments = findCommentHost();
    if (!comments) {
      // 动态/视频的评论组件是懒加载的，先滚动到评论区。
      window.scrollTo(0, document.body.scrollHeight * 0.55);
      await sleep(1800);
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1800);
      comments = findCommentHost();
    }
    let box = comments ? findCommentBox(comments) : null;
    // Some video pages mount the host before the comment box; retry after
    // scrolling instead of failing immediately.
    for (let attempt = 0; !box && attempt < 3; attempt += 1) {
      window.scrollBy(0, 700);
      await sleep(1200);
      comments = findCommentHost();
      box = comments ? findCommentBox(comments) : null;
    }
    if (!comments) throw new Error('页面没有评论组件（bili-comments）');
    if (!box) throw new Error('找不到评论框（bili-comment-box）；请确认评论区已加载并且页面已登录');

    const editor = await activateBox(box);
    setEditorText(editor, content);

    const imageButton = findImageButton(box);
    if (!imageButton) throw new Error('找不到评论图片按钮');

    const file = await base64ToFile({ imageBase64, imageName, imageType });
    const input = await captureFileInput(box, imageButton);

    // Track every upload_bfs request. Retries or duplicate component handling
    // can produce more than one upload; waiting for only the first response
    // lets the script publish before the form has attached pictures.
    const originalFetch = window.fetch;
    const uploadRequests = [];
    window.fetch = async function patchedUploadFetch(...args) {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      const isUpload = String(url).includes('/x/dynamic/feed/draw/upload_bfs');
      const record = { at: Date.now(), json: null };
      if (isUpload) uploadRequests.push(record);
      try {
        const response = await originalFetch.apply(this, args);
        if (isUpload) {
          response.clone().json().then((json) => { record.json = json; }).catch(() => {
            record.json = { code: -1, message: 'upload response is not JSON' };
          });
        }
        return response;
      } catch (error) {
        if (isUpload) record.json = { code: -1, message: String(error?.message || error) };
        throw error;
      }
    };
    try {
      assignFile(input, file);
      await waitForUploadRequests(uploadRequests, {
        timeoutMs: Math.min(timeoutMs, 45_000),
        settleMs: 1200,
      });
      if (!(await waitForUpload(box, timeoutMs))) {
        throw new Error('图片上传未完成（未检测到图片预览）');
      }
      // Let the comment component commit its picture state before publishing.
      await sleep(300);
    } finally {
      window.fetch = originalFetch;
    }

    const publish = box.shadowRoot.querySelector('#pub button');
    if (!publish) throw new Error('找不到发布按钮');
    if (publish.disabled) throw new Error('发布按钮不可用（未登录或内容为空）');

    const capture = await waitForRpid(timeoutMs);
    let responseJson = null;
    let requestPictures = [];
    try {
      publish.click();
      const captured = await capture.wait();
      responseJson = captured?.json || null;
      requestPictures = captured?.requestPictures || [];
    } finally {
      capture.restore();
    }

    if (responseJson && responseJson.code !== 0) {
      throw new Error(`评论发布失败：${responseJson.code} ${responseJson.message || ''}`);
    }
    const responseContent = responseJson?.data?.reply?.content;
    const responseHasPictures = Boolean(responseContent
      && Object.prototype.hasOwnProperty.call(responseContent, 'pictures'));
    const responsePictures = responseHasPictures && Array.isArray(responseContent.pictures)
      ? responseContent.pictures
      : [];
    const pictures = responseHasPictures ? responsePictures : requestPictures;
    const pictureSource = responseHasPictures ? 'response' : 'request';
    const pictureSummary = pictures.map((picture) => {
      if (typeof picture === 'string') return { url: picture, width: 0, height: 0, size: 0 };
      return {
        url: picture.img_src || picture.url || '',
        width: Number(picture.img_width ?? picture.width) || 0,
        height: Number(picture.img_height ?? picture.height) || 0,
        size: Number(picture.img_size ?? picture.size) || 0,
      };
    }).filter((picture) => picture.url);
    const hasImage = pictureSummary.length > 0;
    const pictureCount = pictureSummary.length;
    const rpid = responseJson?.data?.rpid_str || responseJson?.data?.rpid || null;
    const baseUrl = location.href.split('#')[0];
    if (!rpid) {
      const published = await waitForPublishedComment(comments, content, Math.min(timeoutMs, 15_000));
      if (!published) {
        throw new Error('评论提交结果未知：未捕获 /x/v2/reply/add 响应，也没在页面看到新评论；请先检查评论列表，不要直接重试');
      }
      return {
        ok: hasImage,
        action: 'comment_browser',
        text: content,
        image: imageName,
        rpid: null,
        state: null,
        published_unknown: true,
        has_image: hasImage,
        picture_count: pictureCount,
        pictures: pictureSummary,
        picture_source: pictureSource,
        link: baseUrl,
        result: null,
        note: hasImage
          ? '页面已出现新评论，但没有捕获到 rpid；请用 comments 工具按内容确认。'
          : '页面出现新评论，但未确认图片；请立即检查评论列表，不要直接重试。',
      };
    }
    return {
      ok: hasImage,
      action: 'comment_browser',
      text: content,
      image: imageName,
      rpid: String(rpid),
      state: responseJson?.data?.reply?.state ?? null,
      has_image: hasImage,
      picture_count: pictureCount,
      pictures: pictureSummary,
      picture_source: pictureSource,
      link: `${baseUrl}#reply${rpid}`,
      result: { code: responseJson.code, message: responseJson.message },
      note: hasImage ? undefined : '评论已提交，但请求/响应里没有 pictures；请立即检查并删除这条评论。',
    };
  };
})();

