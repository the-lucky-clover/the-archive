import { chatgptConnector } from './chatgpt.js';
import { stubConnector } from './stub.js';

const REGISTRY = {
  chatgpt: chatgptConnector,
  claude: stubConnector('claude', 'https://claude.ai/login'),
  gemini: stubConnector('gemini', 'https://gemini.google.com/app'),
  perplexity: stubConnector('perplexity', 'https://www.perplexity.ai/'),
  grok: stubConnector('grok', 'https://grok.com/'),
  manus: stubConnector('manus', 'https://manus.im/login'),
  genspark: stubConnector('genspark', 'https://www.genspark.ai/login'),
};

export function getConnector(provider) {
  const c = REGISTRY[provider];
  if (!c) throw new Error(`No connector registered for provider: ${provider}`);
  return c;
}
