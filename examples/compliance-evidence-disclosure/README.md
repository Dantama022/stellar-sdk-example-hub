# Compliance Evidence Disclosure Engine

## Features

- Configurable redaction rules for sensitive fields
- Recipient-aware disclosure policies
- Approval workflow support
- Disclosure audit trail generation

## Usage

```typescript
import DisclosureEngine from './index';

const engine = new DisclosureEngine();
engine.defineRedactionRule({
  id: 'rule-1',
  operation: 'remove',
  targetFields: ['internalNotes'],
  recipientTypes: ['external-auditor']
});
```


