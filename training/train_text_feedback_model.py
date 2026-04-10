import argparse
import joblib
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.model_selection import train_test_split
from sklearn.metrics import classification_report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--data', required=True, help='Path to CSV with transcript,label columns')
    parser.add_argument('--model-out', required=True, help='Path to save trained joblib model')
    args = parser.parse_args()

    df = pd.read_csv(args.data)
    if 'transcript' not in df.columns or 'label' not in df.columns:
        raise ValueError('CSV must contain transcript and label columns')

    X_train, X_test, y_train, y_test = train_test_split(
        df['transcript'], df['label'], test_size=0.2, random_state=42, stratify=df['label']
    )

    model = Pipeline([
        ('tfidf', TfidfVectorizer(ngram_range=(1, 2), min_df=1)),
        ('clf', LogisticRegression(max_iter=1000)),
    ])

    model.fit(X_train, y_train)
    predictions = model.predict(X_test)
    print(classification_report(y_test, predictions))

    joblib.dump(model, args.model_out)
    print(f'Model saved to: {args.model_out}')


if __name__ == '__main__':
    main()
