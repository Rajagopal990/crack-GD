# Dataset guidance for improving the project

You asked for datasets for body language, speech, and text analysis. These are the best starting points:

## 1) Speech datasets

### Mozilla Common Voice
Use for speech and pronunciation or ASR experiments.
Website:
https://commonvoice.mozilla.org/

### LibriSpeech
Use for English ASR training and transcription experiments.
Website:
https://www.openslr.org/12

## 2) Body language / pose datasets

### MediaPipe Pose
For this project, you do not need to train pose landmarks from scratch. You can use MediaPipe directly for posture and movement analysis.
Website:
https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/python

### COCO keypoints
If you want to train or benchmark your own pose model later, use COCO keypoints.
Website:
https://cocodataset.org/

## 3) Best custom dataset for this project

For this exact project, the most valuable custom dataset is your own CSV or JSON file with:

- transcript
- duration
- filler_count
- body_language_score
- final_label
- mentor_feedback

That helps you train a project-specific feedback model instead of a generic one.

## Recommended plan

- Use MediaPipe directly for body language first.
- Use Common Voice or LibriSpeech only if you want to build a custom speech model later.
- Build your own labeled transcript dataset from practice sessions for final GD scoring.
