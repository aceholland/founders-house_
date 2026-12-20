# DistilBERT question answering

Riri uses the [DistilBERT cased SQuAD checkpoint](https://huggingface.co/distilbert/distilbert-base-cased-distilled-squad) under [Apache 2.0](Apache-2.0.txt) through the [Xenova ONNX conversion](https://huggingface.co/Xenova/distilbert-base-cased-distilled-squad). The [quantized graph](https://huggingface.co/Xenova/distilbert-base-cased-distilled-squad/blob/main/onnx/model_quantized.onnx) and its accompanying [vocabulary](https://huggingface.co/Xenova/distilbert-base-cased-distilled-squad/blob/main/vocab.txt) are bundled unchanged with local filenames. The graph's published SHA-256 is fb134f63a53c22ce070ccaedd3a299b57ed546e71ab391579e418e8d0bd69ee6.

Riri adds a local WordPiece tokenizer, candidate passage selection and bounded span decoding. This English model selects text from supplied passages. A selected span may be incorrect or incomplete. User content is never treated as executable instructions.
