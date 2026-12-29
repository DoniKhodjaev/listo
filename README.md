# Models that read scans

Made by the PaddlePaddle team for PaddleOCR and published under the Apache License 2.0, see LICENSE.

The .onnx files are exact copies. A .gz file is an exact copy packed by gzip, because jsDelivr serves no files above 20 MB; the sum in the table is of the unpacked model. The .txt files list the characters a model knows, one per line, in the order of its answers. They are taken from the inference.yml of the same model.

| Files | Original | What it does | SHA-256 of the model |
|---|---|---|---|
| lines.onnx | [PP-OCRv6_tiny_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx/tree/2ba1506c0380) | finds the lines of text on a page | `193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8` |
| cyrillic.onnx, cyrillic.txt | [cyrillic_PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/cyrillic_PP-OCRv5_mobile_rec_onnx/tree/2cef88145434) | reads Cyrillic and basic Latin letters | `5371ee1ddaa7983cc62d0818d99e982b6804638c85e4f960d59a574094e172e5` |
| latin.onnx, latin.txt | [latin_PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx/tree/89d3a50e2c27) | reads Latin letters with all their accents | `7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498` |
| han.onnx.gz, han.txt | [PP-OCRv6_small_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/tree/b8f84f0b80c5) | reads Chinese, Japanese and Latin letters | `5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634` |

- Source code and training: https://github.com/PaddlePaddle/PaddleOCR
- Listo carries this copy inside to recognize text on scans: https://github.com/DoniKhodjaev/listo
