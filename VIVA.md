# Viva Preparation

## Object detection

**What is object detection?** It locates and classifies objects with bounding boxes. Classification gives one label for an entire image; detection gives a label and location for each instance.

**What is YOLO?** "You Only Look Once" is a single-stage detector designed to predict boxes/classes efficiently in one inference pass.

**What are IoU and NMS?** IoU measures overlap between two boxes. Non-maximum suppression removes redundant overlapping predictions, retaining the strongest one.

**Precision, recall, and mAP?** Precision is the share of reported detections that are correct; recall is the share of real objects found. mAP summarizes average precision across recall levels/classes at defined IoU thresholds.

## Tracking

**What is multi-object tracking?** It associates detections across video frames to give persistent IDs. Detection answers "what is in this frame"; tracking answers "which previous object is this?"

**Why ByteTrack?** It is a lightweight, widely used tracker that associates high- and selected low-confidence detections, helping maintain IDs without custom training.

**What is a tracking ID?** A temporary per-video identifier such as `person_3`; it is not person identification or re-identification.

## Scene understanding

**What is a scene graph?** A structured set of object nodes and relationship edges, such as `person_1 left_of laptop_2`.

**How are relationships calculated?** Center coordinates determine left/right and above/below; normalized 2D center distance determines near/far; box geometry supports simple containment. These are image-plane estimates, not physical measurements.

**Why metadata?** It produces explainable, fast, testable answers without asking a large model to infer simple counts or geometry.

## VQA and model design

**What is VQA?** Answering natural-language questions about an image. A VLM combines visual and language representations for questions not reliably answered by detection geometry.

**How does the router work?** It classifies a question into counting, object list, existence, spatial, tracking, description, visual reasoning, or unknown. Structured routes use metadata/scene graph; visual routes use the optional VLM.

**Why not send every question to an LLM/VLM?** It is slower, costlier, harder to audit, and less reliable for exact counts. Routing uses the smallest suitable component.

**Why multiple models/components?** Each handles a distinct intelligence: YOLO recognizes, ByteTrack persists identities, rules explain geometry, and VLM handles appearance/activity questions.

**Why confidence-aware routing?** Expensive secondary verification can be reserved for uncertain primary results, balancing accuracy against latency and compute. It must be measured; it is not automatically better.

**Why not always use the largest model?** Larger models usually cost more memory and latency; the correct choice depends on measured accuracy and real-time requirements.

## Dataset

**What is COCO and why use it?** Microsoft COCO is a standard detection dataset with diverse everyday images and annotations, making it a practical pretrained-model/evaluation basis.

**What does the COCO API do?** It reads official annotations for categories, images, boxes, and evaluation-related data.

**Training vs validation vs test?** Training updates model weights, validation chooses/configures models, and test is held out for final unbiased reporting.

**What is LVIS and why not initially include it?** LVIS has many more long-tail categories. It increases scope, downloads, and runtime complexity; the initial project is intentionally COCO-based and runnable.

---

## Adaptive Detection

**What is the adaptive pre-inference pipeline?** A condition-aware module that measures per-frame image quality (brightness and sharpness) before YOLO inference and selectively applies image enhancement only when degradation is detected. Healthy frames pass through unchanged with zero overhead.

**What are the two quality metrics used?**
- **Brightness μ_g**: the mean of the grayscale channel (0–255). A low value indicates an underexposed or nighttime frame.
- **Sharpness σ_L²**: the variance of the Laplacian response applied to the grayscale image. A low value indicates motion blur or optical defocus.

**What is CLAHE and why is it used for dark frames?** CLAHE (Contrast Limited Adaptive Histogram Equalization) enhances local contrast by equalizing histograms in small tiles rather than globally, preventing over-amplification of noise. It is applied selectively to the L-channel of the LAB colour space.

**Why the LAB colour space for CLAHE?** LAB separates luminance (L) from colour information (A and B channels). Applying CLAHE only to L brightens the image without shifting hues or saturating colours, preserving natural colour appearance after enhancement.

**What is the Laplacian and why use its variance for blur detection?** The Laplacian operator is a second-order derivative filter that responds strongly to edges and fine detail. In a sharp image, edge responses are high and their variance is large. In a blurry image, edges are suppressed and variance falls — making Laplacian variance a reliable, single-pass sharpness proxy.

**What is unsharp masking?** A sharpening technique: `1.5 × img − 0.5 × GaussianBlur(img, (0,0), 3)`. It subtracts a blurred version of the image from the original, amplifying high-frequency edges. The result is a crisper image with more pronounced details.

**Why couple image enhancement with confidence threshold relaxation?** Enhancement recovers suppressed signal, but the recovered predictions are inherently less certain than those on clean frames. Lowering the detection threshold from 0.25 to 0.20 allows the model to surface marginal proposals that would otherwise be discarded, recovering true positives that the degraded image quality would have silenced.

**What are the tradeoffs of adaptive thresholding?** Under mild dark or blur degradation, adaptive mode yields measurable recall gains (e.g. +7.4% vehicle recall on nighttime video, +10 percentage points precision on dark COCO8 frames). Under severe blur (21×21 Gaussian, Laplacian variance ≈ 0), relaxing the threshold admits false positives — the system correctly identifies the frame as blurry and applies enhancement, but the signal loss is too great to fully recover. In these extreme cases, precision drops while recall remains marginal. This tradeoff is expected and documented; the system does not apply any enhancement to clean frames, so there is zero risk of degrading healthy-frame performance.

**How does the pipeline avoid penalising clean frames?** Both thresholds (DARK_THRESHOLD=70, BLURRY_THRESHOLD=100) are only triggered when quality falls below them. On a well-lit, sharp frame neither condition fires, so the image is returned pixel-identical and the confidence threshold is unchanged. The ablation confirms clean-frame parity: fixed and adaptive modes produce identical precision, recall, and F1 on undegraded input.

**How is the adaptive result surfaced to the user?** The `AdaptiveResult` dataclass carries the processed image, the adjusted confidence, the original brightness and sharpness measurements, and a `triggered` list (e.g. `["dark", "blur"]`). The FastAPI response includes an `adaptive` JSON object, and the annotated frame displays a colour-coded badge (green for clean, amber for enhanced) showing the pipeline summary.
