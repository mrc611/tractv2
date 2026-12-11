# Animated emoji artwork attribution

The .tgs files in this directory are the Telegram animated emoji catalog
parsed from [Saeed Tahmtan's Telemoji](https://github.com/saeedtahmtan/telemoji)
at commit `4f45fca016c71de9d2a9e15c07ae1fe3d8327a28` by `scripts/import-animated-assets.mjs`.
Categories: animated (599), dice (78), flags (251), generic_anim (6), premium_gifts (3), reactions (121), status (11), topic_icons (112).

A .tgs file is a gzipped Lottie JSON animation; every file was gunzipped
and probed during import — all are authored at 60 fps (512×512) and are
played looped endlessly. `manifest.json` records the per-file fps/frames.

The artwork rights remain with their respective holders. As the upstream
README notes, Telegram's artwork is distinct from Telemoji's repository
and website license. This notice grants no license to the artwork; use
is subject to [Telegram's applicable terms](https://telegram.org/tos).
