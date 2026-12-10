import json
import os
import subprocess
import time


def content_to_string(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return '\n'.join(str(block.get('text', '')) if isinstance(block, dict) else str(block) for block in content)
    return str(content or '')


def build_prompt(messages):
    lines = ['This is an isolated LLM backend request. Do not use tools, read files, or access external systems. Answer the requested content directly.']
    for message in messages:
        role = str(message.get('role', 'user')).capitalize()
        lines.append(f"{role}:\n{content_to_string(message.get('content'))}")
    return '\n\n'.join(lines)


def chat(messages, retries=2, timeout=300, model=None):
    prompt = build_prompt(messages)
    binary = os.environ.get('ASTRA_BIN', 'astra')
    last_error = None
    for attempt in range(retries + 1):
        args = [binary, 'chat', '--no-resume', '-y', '--permission-mode', 'deny', '--json', '--no-color', '--stdin']
        if model:
            args += ['--model', model]
        try:
            result = subprocess.run(args, input=prompt, text=True, capture_output=True, timeout=timeout)
            data = json.loads(result.stdout or '')
            if result.returncode != 0 or data.get('success') is not True or data.get('final_state') != 'completed':
                raise RuntimeError(f"Astra backend failed: status={result.returncode}, final_state={data.get('final_state')}, warning={data.get('warning') or data.get('error_kind')}")
            if data.get('tool_calls_count', 0) != 0 or data.get('tools_used'):
                raise RuntimeError('Astra backend safety violation: tools were used in deny mode')
            text = data.get('text')
            if not isinstance(text, str) or not text.strip():
                raise RuntimeError('Astra backend returned empty text')
            return text
        except Exception as error:
            last_error = error
            if 'safety violation' in str(error) or attempt >= retries:
                break
            time.sleep((attempt + 1) * 2)
    raise RuntimeError(str(last_error))
