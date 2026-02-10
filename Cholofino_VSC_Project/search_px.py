
import os
import re

patterns = [
    r'ctrlKey.*shiftKey.*[Xx]',
    r'shiftKey.*ctrlKey.*[Xx]',
    r'ctrlKey.*shiftKey.*88',
    r'shiftKey.*ctrlKey.*88',
    r'code\s*===\s*["\']KeyX["\']'
]

def search_files(directory):
    for root, dirs, files in os.walk(directory):
        for file in files:
            if file.endswith('.js') or file.endswith('.html'):
                path = os.path.join(root, file)
                try:
                    with open(path, 'r', encoding='utf-8') as f:
                        content = f.read()
                        for pattern in patterns:
                            if re.search(pattern, content):
                                print(f"Found in {path}: {pattern}")
                except Exception as e:
                    print(f"Error reading {path}: {e}")

search_files(os.getcwd())
