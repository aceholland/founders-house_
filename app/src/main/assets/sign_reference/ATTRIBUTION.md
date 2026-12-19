# INCLUDE sign reference videos

These individually labelled videos are from **INCLUDE: A Large Scale Dataset
for Indian Sign Language Recognition** by Advaith Sridhar, Rohith Gandhi
Ganesan, Pratyush Kumar and Mitesh M. Khapra (ACM Multimedia 2020).

- Source dataset: https://zenodo.org/records/4010759
- Official dataset card: https://huggingface.co/datasets/ai4bharat/INCLUDE
- Paper: https://doi.org/10.1145/3394171.3413528
- License: [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)

The entries were retrieved directly from the original Zenodo ZIP archives,
with the archive entry names and CRC checked. They were transcoded to H.264
MP4 at 480-pixel height and 24 fps, and audio was removed. The original
labels and archive paths are preserved in `manifest.json`, together with
SHA-256 checksums of the original and transcoded files.

The clips are isolated reference examples recorded in Chennai. They show
one documented regional use and serve as learning material for exact
labelled vocabulary.

The app's reference matcher uses normalized hand and upper-body landmark
templates derived from these videos with MediaPipe 0.10.21 and the existing
hand and pose task models. The reproducible extraction script is
`scripts/extract_reference_sign_templates.py`; its output and source
checksums are recorded in `reference_templates_manifest.json`.
Reference recognition covers the labelled isolated signs, subject to
tracking quality and matching ambiguity. Sentence grammar, regional
variation and signer-independent recognition accuracy require separate
validation.
