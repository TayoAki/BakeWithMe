# Forme Studio

Forme is a Canva-inspired browser design studio. Search and preview templates or start from a blank design in pixels, inches, centimeters, or millimeters. Format parts of a text box, add text to shapes, arrange and group layers, crop and replace images, and manage pages. Download selected pages as a digital PDF, a PNG or JPG, or a ZIP of page images. Digital PDF embeds the supported bundled fonts and keeps supported text searchable. Signed-in workspaces save designs, folders, and Trash to the Forme server. Guest projects save in the current browser.

## Run locally

With Node.js 22.16 or newer, run the editor in guest mode during frontend development.

```sh
npm ci
npm run dev
```

Run the account-backed app locally with the production server.

```sh
npm run build
FORME_COOKIE_SECURE=0 npm start
```

Use `npm test` for the design model and workspace API checks. `PORT` defaults to 4177. The server stores workspaces in `~/.local/share/forme-studio/workspaces.sqlite`. For hosting, set `FORME_DB_PATH` to a file on a persistent, backed-up volume and `FORME_PUBLIC_ORIGIN` to the app's HTTPS origin. Keep secure session cookies enabled over HTTPS.

Existing guest projects can be copied to an account with **Account → Import browser projects**. This leaves the browser copies in place and skips IDs already present in the account. Forme reports stale saves if a second tab or device saved first. **Keep changes in this browser and reload** preserves changed work for reimport when browser storage has space. Each signed-in workspace supports up to 24 MiB of project, folder, and conversation data, including embedded uploads. This deployment uses one server and one database. Account recovery, subscription billing, and collaboration are future work.

## Ideate and Editor

Sign in to brainstorm in **Ideate**. Forme uses recent turns as conversation context. Ask to see a design or choose **Generate concept** to get an inline concept preview. **Open in editor** creates an editable project with separate text, shapes, and image frames on the right. Open an earlier conversation from **Chats**. Choose **Home** to browse projects and templates in the right-hand pane while keeping the current conversation. On a phone, the top navigation switches between Home, Ideate, and the editor.

## Design chat

Choose **Design with chat** on Home or **Use a layout reference** in Ideate. The reference plan opens beside the conversation. To revise a page in Editor, open **Design chat**, select layers directly or use **Circle layers**, and preview the edit. Applying a revision creates one Undo step.

Use **Upload reference** for the layout and **Add your photos** for up to four images to place in the new design. Give each photo a role, such as “Agent portrait” or “Living room.” Paste the new wording under **Your copy** or load a UTF-8 plain-text file. Each nonblank line becomes a separate text layer, up to 32 lines of 250 characters each. With a reference and new copy, Forme uses only the supplied lines as text. Choose a format to set the canvas size, or leave it on Auto. Forme checks that AI drafts include all supplied photos and exact copy before showing them. Local drafting can also place the photos and copy in a built-in layout.

Choose **Review artwork** to see the detected image frames and their instructions. Forme uses the Ideate conversation and your draft brief to guide the plan. Preview the source crops where available. Select up to two images to recreate and add optional change notes to each. **Create concept** generates the selected images with GPT Image through OpenRouter, then saves an editable preview in your Ideate conversation. Use **Open in editor** to work on the design. Your uploads take priority. Unselected images use a reference crop or a placeholder. Rebuilding the layout, assigning content, and generating each image count toward the AI request limit. Regular Ideate photo generation uses `bytedance-seed/seedream-5-0-flash` by default and can be configured with `FORME_IMAGE_MODEL`.

New AI drafts are laid out on a shared grid. Before showing the preview, Forme measures the actual fonts, aligns related text, and fits closely spaced copy. It adjusts plain text color when a replacement passes the contrast check at every sampled point, and reports remaining layout and contrast problems. The draft can designate decorative overlaps and edge-positioned text to keep their original placement. Japanese kana and kanji can use the bundled Noto Sans JP fallback in the editor and image exports.

After a text edit, **Layout issues** shows text collisions and copy that extends beyond a page, card, or band. Select the affected layer and choose **Fit text**, or use **Preview fit** in the check panel. Forme tries smaller sizes above a readable minimum and can move text slightly within its card. Applying a fit updates only the selected layer and takes one Undo step. **Pick overlapping layer** opens a list from the selection toolbar or by right-clicking an overlap. Ctrl-click (Command-click on Mac) cycles through stacked layers on the canvas. Select several service groups and choose **Position → Arrange → Tidy up** to align and space them as units.

Local drafting works without credentials. It uses built-in layouts, extracts a reference palette, and supports common layer edits such as wider crops and metallic finishes. For signed-in AI generation, provide `OPENROUTER_API_KEY` to the production server and restart it. The default model is `google/gemini-3.5-flash`. Set `FORME_CHAT_MODEL` to use another vision model with JSON responses. The credential stays on the server. AI mode sends the prompt, recent conversation, supplied copy, attached images, or selected layer settings to the provider as needed. `FORME_AI_DAILY_LIMIT` and `FORME_AI_GLOBAL_DAILY_LIMIT` default to 20 requests per account and 100 total. Provider attempts count once they are sent, and allowances reset at midnight UTC.

Use **Crop** to adjust the focal point, **Mask** to shape a photo, and **Add fade** to place a separate gradient over it. Shape **Effects** controls gradient stops and shadow. **Stacked paper preview** displays the active page in a mockup. The regular downloads use the flat design.

## Slideshow reels

From Home, choose **Reel** to start blank or customize **Property Walkthrough**. Use **Add photos** in the slide strip to create one slide per image. Each slide uses the regular editor for photo crops, text, shapes, and other layers. Select a slide to set its duration, then use the earlier and later buttons to reorder it. **Preview** lets you play or scrub through the Reel. **Dissolve** blends adjacent slides around each cut while keeping the total duration.

Choose **Share → Download → MP4 video** to export all visible slides in timeline order as a silent 1080 × 1920 H.264 video at 30 fps. Forme encodes MP4 in the browser using WebCodecs. Use a browser with H.264 encoding, such as a current Chrome or Edge browser, on HTTPS or localhost.

The MP4 writer uses [Mediabunny 1.66.5](https://www.npmjs.com/package/mediabunny/v/1.66.5). Its source is included in the [published package](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.5.tgz) under the [Mozilla Public License 2.0](public/licenses/mediabunny-MPL-2.0.txt).

## Print PDF

Choose **Download → PDF → Print (RGB)**. Trim size comes from the design at 96 design pixels per inch. Custom designs made in inches, centimeters, or millimeters keep their physical dimensions. Select a bleed width and optional crop marks. The page background extends across the bleed area, and artwork outside the trim is included up to the bleed edge. Extend edge images and shapes manually. Forme targets up to 300 ppi for rasterized artwork, subject to canvas size limits and the original image resolution.

Download checks the chosen pages for missing images and text layout issues. PDF preflight also reports substitute fonts and layers that will be rasterized for flipped text or unsupported glyphs. Print output uses RGB and ordinary PDF page boxes. Check your print provider's required color space, bleed and file standard.

## Self-host and embed

Build and run the Docker image locally. The named volume keeps accounts and projects when the container is replaced.

```sh
docker build -t forme-studio .
docker run --name forme-studio -p 127.0.0.1:4177:4177 \
  -e FORME_COOKIE_SECURE=0 -v forme-studio-data:/data forme-studio
```

For a production embed, run Forme as a separate service on an HTTPS sibling subdomain of your app. Send all requests for that subdomain to Forme, keep secure cookies enabled, and set `FORME_PUBLIC_ORIGIN` to the Forme origin. Pass `OPENROUTER_API_KEY` through your host's secret settings to enable AI. Keep the mounted `/data` volume for workspace storage.

```html
<iframe
  title="Forme Studio"
  src="https://design.example.com/"
  style="width:100%;height:85vh;min-height:640px;border:0"
></iframe>
```

With a host at `https://app.example.com`, both apps share a site, so Forme’s session cookie is available in the iframe. Users sign in to Forme and save their projects there. If your app sets Content Security Policy, allow the Forme origin in its `frame-src` directive.
