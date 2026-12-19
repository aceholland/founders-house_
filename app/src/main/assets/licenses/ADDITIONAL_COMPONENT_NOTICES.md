# Additional third-party notices for Guide Agent

## Collaborative Guide and Stories

The MIT notices for Curbcut's model, preprocessing and test data, Microsoft's Soundscape distance callout method and Ajay Gujja's Kahani reading flow accompany this file as [Curbcut](Curbcut-MIT.txt), [Soundscape](Soundscape-MIT.txt) and [Kahani](Kahani-MIT.txt). The bundled Bengaluru pedestrian data is © OpenStreetMap contributors and is distributed under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Its source and modifications are in [the map notice](../maps/NOTICE.txt).

The following notices accompany the on-device OCR, speech and sign features. The complete Apache License 2.0 is supplied in [Apache-2.0.txt](Apache-2.0.txt) for the components using that license. The accompanying files reproduce upstream notices and license texts.

## OCR and language data

This software is based in part on the work of the Independent JPEG Group.

The standard Tesseract4Android 4.9.0 package (`cz.adaptech.tesseract4android:tesseract4android:4.9.0`) contains the Tesseract, Leptonica, JPEG and PNG native libraries. Its Android wrapper acknowledges tess-two and Tesseract Tools for Android as upstream sources.

| Component | License and notice | Source |
| --- | --- | --- |
| Tesseract4Android 4.9.0, Adaptech s.r.o. and contributors | Apache-2.0 | [LICENSE at release commit](https://github.com/adaptech-cz/Tesseract4Android/blob/15c534717b1cb58261b58d4e4c1200c7f81f668c/LICENSE), [release notes](https://github.com/adaptech-cz/Tesseract4Android/releases/tag/4.9.0) |
| Tesseract OCR 5.5.1 | Apache-2.0 | [Vendored LICENSE](https://github.com/adaptech-cz/Tesseract4Android/blob/15c534717b1cb58261b58d4e4c1200c7f81f668c/tesseract4android/src/main/cpp/tesseract/src/LICENSE) |
| Leptonica 1.85.0 | BSD-2-Clause, [license](Tesseract-Leptonica-1.85.0-LICENSE.txt) | [Vendored license](https://github.com/adaptech-cz/Tesseract4Android/blob/15c534717b1cb58261b58d4e4c1200c7f81f668c/tesseract4android/src/main/cpp/leptonica/src/leptonica-license.txt) |
| IJG libjpeg v9f | IJG license, [README and legal notice](Tesseract-libjpeg-v9f-README.txt) | [Vendored README](https://github.com/adaptech-cz/Tesseract4Android/blob/15c534717b1cb58261b58d4e4c1200c7f81f668c/tesseract4android/src/main/cpp/libjpeg/src/README) |
| libpng 1.6.48 | PNG Reference Library License, [license](Tesseract-libpng-1.6.48-LICENSE.txt) | [Vendored license](https://github.com/adaptech-cz/Tesseract4Android/blob/15c534717b1cb58261b58d4e4c1200c7f81f668c/tesseract4android/src/main/cpp/libpng/src/LICENSE) |
| English and Hindi `tessdata_fast` trained data | Apache-2.0 | [LICENSE at examined revision](https://github.com/tesseract-ocr/tessdata_fast/blob/87416418657359cb625c412a48b6e1d6d41c29bd/LICENSE) |

## Offline speech and speaker models

Vosk Android 0.3.75 (`com.alphacephei:vosk-android:0.3.75`) is published by Alpha Cephei Inc under Apache-2.0. Android integration sources include copyright notices from Alpha Cephei Inc, 2019. The published Maven source JAR's ten Java files match Vosk commit `625e44c62607a3b48fec6d72a30118448909e83f` after normalization of line endings. The API license and the 2019–2021 build script are provided upstream at [COPYING](https://github.com/alphacep/vosk-api/blob/625e44c62607a3b48fec6d72a30118448909e83f/COPYING) and [Android native build script](https://github.com/alphacep/vosk-api/blob/625e44c62607a3b48fec6d72a30118448909e83f/android/lib/build-vosk.sh). The Vosk Android demo also served as a reference for the Android integration and is licensed under Apache-2.0. [Vosk Android demo COPYING](https://github.com/alphacep/vosk-android-demo/blob/a5e58ec399135f78325bd3e289849fc3fb57ce96/COPYING).

The packaged `vosk-model-small-en-us-0.15.zip` and `vosk-model-spk-0.4.zip` have Apache-2.0 licenses according to the publisher's [model catalog](https://alphacephei.com/vosk/models). The original model attribution and development information are included verbatim in the [US English model README](Vosk-model-small-en-us-0.15-README.txt) and [speaker model README](Vosk-model-spk-0.4-README.txt).

### Vosk native library notices

The Vosk Android build script identifies OpenBLAS, CLAPACK, libf2c, Kaldi and OpenFST. Symbols in the distributed arm64 library identify code from the BLAS, CLAPACK, libf2c, Kaldi and OpenFST libraries.

| Component | License and notice | Source |
| --- | --- | --- |
| OpenBLAS v0.3.20 | BSD-3-Clause, [OpenBLAS license](Vosk-OpenBLAS-0.3.20-LICENSE.txt) | [OpenBLAS LICENSE](https://github.com/OpenMathLib/OpenBLAS/blob/0b678b19dc03f2a999d6e038814c4c50b9640a4e/LICENSE) |
| GotoBLAS and reference BLAS code in OpenBLAS | [GotoBLAS license](Vosk-OpenBLAS-GotoBLAS-LICENSE.txt), [Netlib reference BLAS terms](Vosk-OpenBLAS-reference-BLAS-LICENSE.txt) | [GotoBLAS license](https://github.com/OpenMathLib/OpenBLAS/blob/0b678b19dc03f2a999d6e038814c4c50b9640a4e/GotoBLAS_00License.txt), [reference BLAS license](https://github.com/OpenMathLib/OpenBLAS/blob/0b678b19dc03f2a999d6e038814c4c50b9640a4e/reference/LICENSE) |
| CLAPACK v3.2.1 | BSD-3-Clause, [COPYING](Vosk-CLAPACK-3.2.1-COPYING.txt) | [CLAPACK COPYING](https://github.com/alphacep/clapack/blob/f4e1647de96343fb20eea08a9d4f0e0d04c31c51/COPYING) |
| libf2c from CLAPACK | [AT&T, Lucent and Bellcore notice](Vosk-CLAPACK-libf2c-NOTICE.txt) | [libf2c Notice](https://github.com/alphacep/clapack/blob/f4e1647de96343fb20eea08a9d4f0e0d04c31c51/F2CLIBS/libf2c/Notice) |
| Kaldi, Android build branch | Apache-2.0, [legal notices and complete COPYING](Vosk-Kaldi-COPYING.txt) | [Examined Android branch revision](https://github.com/alphacep/kaldi/blob/8b7fecf92b329b7253d9d1cd97898c8b13f9aef3/COPYING) |
| OpenFST, Vosk fork | Apache-2.0, [COPYING](Vosk-OpenFST-COPYING.txt) and [AUTHORS](Vosk-OpenFST-AUTHORS.txt) | [Examined fork revision](https://github.com/alphacep/openfst/blob/18e94e63870ebcf79ebb42b7035cd3cb626ec090/COPYING) |

The Vosk Android 0.3.75 AAR has SHA-256 `ab2f8b91ac8051561aa325546b35fed9a68b36b8121bac5c6fb927525c4adfad`. The published AAR includes its native library, with the corresponding native build recipe leaving the Kaldi and OpenFST checkout revisions unpinned. The distributed notices above use the available source revisions shown in the table. A manifest for the exact linked native source revisions and any local patches is unavailable in the AAR.

### Java Native Access (JNA) and embedded native code

Vosk Android requires `net.java.dev.jna:jna:5.18.1`. JNA is available under Apache-2.0 or LGPL-2.1-or-later. Guide Agent uses the Apache-2.0 option. [JNA's license declaration](JNA-5.18.1-LICENSE.txt) was extracted from the published AAR's `classes.jar` and matches the [upstream declaration at release commit](https://github.com/java-native-access/jna/blob/3c493c1642b1555d541755e0984c968ba6c0f540/LICENSE) byte for byte.

- JNA embeds libffi 3.4.4, which is provided with its [MIT-style license](JNA-libffi-3.4.4-LICENSE.txt). [Vendored libffi LICENSE](https://github.com/java-native-access/jna/blob/3c493c1642b1555d541755e0984c968ba6c0f540/native/libffi/LICENSE).
- The JNA ARM binaries identify the Android GCC 4.9.x compiler and define compiler runtime symbols. The GCC runtime terms include the [GNU GPL version 3](JNA-GCC-4.9-COPYING3.txt) and [GCC Runtime Library Exception version 3.1](JNA-GCC-4.9-RUNTIME-EXCEPTION.txt), which permits use of the eligible runtime code in independently compiled applications under their chosen terms. The exact GCC build revision is unavailable in the AAR. The notices come from the [Android GCC 4.9 toolchain source](https://android.googlesource.com/toolchain/gcc/+/refs/heads/ndk-r11-release/gcc-4.9/).

### Android LLVM runtime

The distributed Tesseract4Android native binaries identify LLVM Android commit `d8003a456d14a3deb8054cdaa529ffbf02d9b262` (Clang 18.0.3). The Vosk native binaries identify LLVM Android commit `97a699bf4812a18fb657c2779f5296a4ab2694d2` (Clang 19.0.1). The library binaries include static C++ runtime code. The following LLVM runtime license and credit files, containing the Apache-2.0 license with LLVM exceptions and legacy notices, are identical at both identified commits.

| Component | License and credit files | Source |
| --- | --- | --- |
| libc++ | [License](LLVM-libcxx-LICENSE.txt), [credits](LLVM-libcxx-CREDITS.txt) | [Android LLVM libc++](https://android.googlesource.com/toolchain/llvm-project/+/97a699bf4812a18fb657c2779f5296a4ab2694d2/libcxx/) |
| libc++abi | [License](LLVM-libcxxabi-LICENSE.txt), [credits](LLVM-libcxxabi-CREDITS.txt) | [Android LLVM libc++abi](https://android.googlesource.com/toolchain/llvm-project/+/97a699bf4812a18fb657c2779f5296a4ab2694d2/libcxxabi/) |
| compiler-rt | [License](LLVM-compiler-rt-LICENSE.txt), [credits](LLVM-compiler-rt-CREDITS.txt) | [Android LLVM compiler-rt](https://android.googlesource.com/toolchain/llvm-project/+/97a699bf4812a18fb657c2779f5296a4ab2694d2/compiler-rt/) |

## Indian Sign Language feature normalization

Guide Agent's sign feature normalization adapts an approach from ISLKit, copyright (c) 2026 Jayraj, under its [MIT license](ISLKit-MIT.txt). [ISLKit LICENSE at examined revision](https://github.com/jbrathwa/islkit/blob/6acf88922ff3708aeb6c1fbeadfdc44cb52d788f/LICENSE).

## Local depth, face embeddings, neural OCR and ISL references

- Google's Project Guideline depth model is redistributed under Apache-2.0, with the original checkout and model card identified in [THIRD_PARTY.md](THIRD_PARTY.md). Kotlin geometry and calibration source includes the attribution and modification notes.
- Google's published LiteRT 1.4.2 Android package includes the [extracted license](LiteRT-1.4.2-LICENSE.txt). The Intel Open Model Zoo 0095 face-embedding artifact includes the [original and conversion notice](INTEL_FACE_MODEL_NOTICE.txt).
- PaddlePaddle PP-OCRv5 model and configuration provenance and the adapted decoding steps are documented in the [PaddleOCR notice](PADDLEOCR_NOTICE.txt). Its runtime, Microsoft ONNX Runtime 1.22.0, includes the [MIT license](ONNXRuntime-1.22.0-LICENSE.txt) and [third-party notices](ONNXRuntime-1.22.0-ThirdPartyNotices.txt).
- INCLUDE sign reference videos and derived landmarks are available under CC BY 4.0 with the [dataset attribution](../sign_reference/ATTRIBUTION.md), [original archive provenance](../sign_reference/manifest.json) and [template manifest](../sign_reference/reference_templates_manifest.json).
