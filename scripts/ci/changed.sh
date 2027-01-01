#!/bin/bash
# changed.sh <files.txt>: from the changed files to  PAGES (pictures),  SUITES (tests),  RUST (yes|no).
set -euo pipefail
PAGES=(); SUITES=(); RUST=no; SHARED=no
add() { PAGES+=($1); SUITES+=($2); }
while read -r f; do
  case "$f" in
    share/open.html|*/frontend/opener/*|*/security_opener.html|*/build-opener.mjs) add "security transfers" "security send_more";;
    share/*|qa/share_page.mjs) add "" "share_page send_more";;
    */transfers.rs|*/transfers/*.rs|*/nearby.rs) RUST=yes; add transfers "transfers send_more phone";;
    *Transfers.tsx|*/modules/transfers/*|*/transfers.css|*/nearby.html|*/nearby.js|qa/transfers.mjs|qa/send_more.mjs) add transfers "transfers send_more";;
    */humanizer.rs|*/data/humanizer/*) RUST=yes; add ai humanizer;;
    *HumanizeDialog.tsx|*/humanizer.css|qa/humanizer.mjs) add ai humanizer;;
    qa/ai_exam/*|*/data/science/*) RUST=yes; add ai pages;;
    */sponsorblock.rs|*/gallery.rs) RUST=yes; add "settings media" media_extras;;
    *SponsorOptions.tsx|qa/media_extras.mjs) add "settings media" media_extras;;
    */ocr_layer.rs) RUST=yes; add images-pdf ocr;;
    *SearchTab.tsx|*/utils/ocr.ts|qa/ocr.mjs|qa/fixtures/ocr-*|application/frontend/public/ocr/*) add images-pdf ocr;;
    */science/*|*/calc.rs|*/units.rs|*/quantities.rs|*/code_audit.rs|*/omnibrain_*.rs) RUST=yes; add ai "pages ai_widgets";;
    *AiWidgets.tsx|*/widgets.css|qa/ai_widgets.mjs) add ai ai_widgets;;
    qa/mock_services.mjs) add "transfers ai" "transfers send_more humanizer myai";;
    */services.rs|*/humanizer.rs) RUST=yes; add ai "humanizer myai";;
    *MyAis.tsx|qa/myai.mjs) add ai myai;;
    */security.rs) RUST=yes; add security "security imgworkshop";;
    */clip.rs|*/fit.rs|*/converter.rs|*/compressor.rs|*modules/files/*|*FileConverter.tsx|*UniversalCompressor.tsx|*/clip.css|*/files.css|qa/clip.mjs) case "$f" in *.rs) RUST=yes;; esac; add "converter compressor" "clip files_real odd";;
    */unpack.rs|*/unpack/*|*/files/Unpack.tsx|*/utils/archives.ts|qa/unpack.mjs) case "$f" in *.rs) RUST=yes;; esac; add compressor "unpack files_real odd";;
    */power.rs|*/given.rs|*/clipboard.rs|*/play.rs|*/hotkey.rs|*/win32_around.rs|*/utils/around.ts|*/utils/given.ts|*/utils/offer.ts|*/utils/places.ts|*/state/power.ts|*WhenDone.tsx|*DropAnywhere.tsx|*/settings/Outside.tsx|qa/around.mjs) case "$f" in *.rs) RUST=yes;; esac; add "home settings" "around drops next";;
    */copies.rs|*/copies/*|*/settings/Copies.tsx|*/utils/restart.ts|qa/copies.mjs) case "$f" in *.rs) RUST=yes;; esac; add settings "copies vault_real";;
    */utils/deeds.ts|*Spotlight.tsx|qa/deeds.mjs) add "home settings" "deeds next";;
    */screens.rs|*SmoothTest.tsx|*/utils/smooth.ts|*/settings/Smooth.tsx|*/smooth.css|qa/smooth.mjs) case "$f" in *.rs) RUST=yes;; esac; add settings smooth;;
    */inspect/*|scripts/ai/*|qa/table.mjs|qa/files.mjs|qa/mock_map.mjs|qa/demo_security.*|*/security-table.css|*assets/world.json|*assets/cities.json) case "$f" in */inspect/*) RUST=yes;; esac; add security "table security odd";;
    */live.rs|*/live_record.rs|*modules/live/*|*NexusLive.tsx|*/live-dock.css|qa/live.mjs|qa/mock_tv.mjs) case "$f" in *.rs) RUST=yes;; esac; add live "live pages";;
    */study/*.rs|*/pages.rs|*/oneshot.rs|*modules/study/*|*/study.css|*/utils/speak.ts|qa/study.mjs|qa/mock_teacher.mjs) case "$f" in *.rs) RUST=yes;; esac; add ai "study imgworkshop";;
    */count.rs|*/count/*.rs|*modules/count/*|*NxCount.tsx|*/count.css|*modules/home/*idget*|*/home-widgets.css|qa/widgets.mjs|qa/count.mjs|qa/calendars.mjs|qa/mock_tmdb.mjs) case "$f" in *.rs) RUST=yes;; esac; add count "count widgets calendars";;
    */vault/documents.rs|*modules/vault/Doc*|*modules/vault/docs.ts|*/documents.css|*modules/vault/kindIcons.ts|qa/documents.mjs|qa/wallet.mjs) case "$f" in *.rs) RUST=yes;; esac; add vault "documents wallet vault_real moves_vault";;
    */settings.rs|*/App.tsx|*SettingsCenter.tsx|qa/together.mjs) case "$f" in *.rs) RUST=yes;; esac; add "home settings" "pages next access together"; SHARED=yes;;
    */archives.rs|*/pictures.rs|*/documents.rs|*/ffmpeg.rs|*/upright.ts|qa/odd.mjs|qa/phone_photo.mjs|qa/fixtures/phone.heic) case "$f" in *.rs) RUST=yes;; esac; add "converter compressor imgworkshop" "files_real pdf_real odd phone_photo photo";;
    */oneshot.rs) RUST=yes; add imgworkshop imgworkshop;;
    */photo.rs|*/photo/tests.rs) RUST=yes; add imgworkshop photo;;
    *modules/imgworkshop/*|*ImgWorkshop.tsx|*/imgworkshop.css|*/photo.css|*imgly-assets.mjs|qa/imgworkshop.mjs|qa/photo.mjs) add imgworkshop "imgworkshop photo";;
    */src/island/*|*/island.css|qa/island.mjs) add settings island;;
    qa/pieces.mjs|*/utils/missing.ts) add "home settings" pages;;
    *modules/security/*|*Security.tsx|*/security.css|*sidebar-editor.css|*SidebarEditor.tsx|*types/sidebar.ts|*navItems.ts|*Credits*|*/credits.css|qa/security.mjs) add security "table security pages credits credits_life credits_film";;
    application/backend/*) RUST=yes; case "$f" in
      */media*) add media "media_api media_real";; */downloader*|*/online.rs) add downloads "dl_real dl_more";; */converter*|*/compressor*) add converter "files_real odd";;
      */pdf*) add images-pdf "pdf_real pdf_write odd";; */qr*) add qr "qr_real qr_more";; */vault*) add vault "vault_real vault_codes vault_files";; */virus*) add virus virus;; */cleaner*) add cleaner clean_real;; */order.rs|*/order/*) add cleaner order;; */analyzer*|*/netspeed*|*/vitals*|*/programs*) add analyzer "computer pc_real";; *) add "home settings" pages;; esac;;
    application/frontend/web-bundle/*|application/frontend/public/*) ;;
    application/frontend/src/*) case "${f,,}" in
      *media*) add media "media_real hand";; *downloadmanager*|*modules/downloads/*|*dl*) add downloads "dl_real dl_more";; *converter*|*modules/files/*|*styles/files*) add converter files_real;; *compressor*) add compressor files_real;;
      *pdf*) add images-pdf "pdf_real pdf_write";; *qr*) add qr "qr_real qr_more";; *vault*) add vault "vault_real vault_codes vault_files documents";; *virus*) add virus virus;; *cleaner*|*order.css) add cleaner "clean_real order";; *analyzer*|*graphics*) add analyzer "analyzer computer pc_real";; *livingart*) add home living;; *showcase*|*livechart*|*motionkit*) add "images-pdf compressor media home" "pages quiet";; *home*) add home "";;
      *settings*) add settings pages;; *tempmail*) add tempmail "pages codes";; *tempnumber*) add tempnumber "pages codes";; *nexuslive*) add live pages;; *aiassistant*|*aimarkdown*|*aiservice*|*utils/markdown*|*utils/latex*|*styles/answer*) add ai "pages myai study";;
      *credits*|*aboutmodal*|*cosmos*|*tool3d*) add home "credits credits_life credits_film";; *) SHARED=yes;; esac;;
  esac
done < "$1"
if [ "$SHARED" = yes ]; then add "home settings media vault" "pages next access drops menu hand"; fi
if [ "$SHARED" = yes ] || [ "$RUST" = yes ]; then SUITES+=(looks); fi
uniq_list() { printf '%s\n' "$@" | tr ' ' '\n' | sed '/^$/d' | awk '!s[$0]++' | paste -sd, -; }
echo "PAGES=$(uniq_list "${PAGES[@]:-}")"; echo "SUITES=$(uniq_list "${SUITES[@]:-}" | tr , ' ')"; echo "RUST=$RUST"; echo "SHARED=$SHARED"
