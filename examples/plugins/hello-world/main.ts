import { Modal, Plugin, getLanguage } from 'obsidian';
import init, { greet } from './backend/pkg/hello_backend.js';

const TEXTS = {
  en: { title: 'Hello world', name: 'Your name', button: 'Greet' },
  es: { title: 'Hola mundo', name: 'Tu nombre', button: 'Saludar' },
};
const lang = () => (getLanguage().startsWith('es') ? 'es' : 'en');

export default class HelloWorldPlugin extends Plugin {
  async onload() {
    // El .wasm se instala junto a main.js: lo declara `synapse.files` en manifest.json
    await init({ module_or_path: await this.app.vault.adapter.readBinary(`${this.manifest.dir}/hello_backend.wasm`) });

    const { title } = TEXTS[lang()];
    const open = () => new HelloModal(this.app).open();
    this.addCommand({ id: 'open', name: title, callback: open });
    this.addRibbonIcon('hand', title, open);
  }
}

class HelloModal extends Modal {
  onOpen() {
    const texts = TEXTS[lang()];
    this.titleEl.textContent = texts.title;

    const form = document.createElement('form');
    form.className = 'hello-world-form';
    const input = document.createElement('input');
    input.placeholder = texts.name;
    input.setAttribute('aria-label', texts.name);
    const button = document.createElement('button');
    button.textContent = texts.button;
    const output = document.createElement('output');

    form.append(input, button);
    form.addEventListener('submit', (evt) => {
      evt.preventDefault();
      output.textContent = greet(input.value, lang()); // ← llamada a Rust
    });
    this.contentEl.append(form, output);
    input.focus();
  }

  onClose() {
    this.contentEl.replaceChildren();
  }
}
