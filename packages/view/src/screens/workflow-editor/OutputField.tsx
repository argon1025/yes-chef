import { fileSchema, isFileSchema, isRecord, type JsonSchema } from '@yes-chef/workflow';
import { useState } from 'react';
import { Button, Input, Icons, EnumSelect, Switch } from '../../ui';
import { useT } from '../../i18n';

const types = ['string', 'file', 'number', 'boolean', 'object'] as const;
type Kind = (typeof types)[number];

/** Common shortcuts for ordinary JSON schema properties, including file leaves and arrays. */
export function OutputField({ schema, onChange }: { schema: JsonSchema; onChange(next: JsonSchema): void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Kind>('string');
  const [many, setMany] = useState(false);
  const [required, setRequired] = useState(true);
  if (schema.type !== 'object' || isFileSchema(schema)) return null;
  if (!open)
    return (
      <Button className="self-start justify-self-start" onClick={() => setOpen(true)}>
        <Icons.Plus size={14} />
        {t('output.addField')}
      </Button>
    );
  const key = name.trim();
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const conflict = Object.hasOwn(properties, key);
  function add() {
    if (!key || conflict) return;
    const item = kind === 'file' ? fileSchema() : { type: kind };
    const field = many ? { type: 'array', items: item } : item;
    const names = Array.isArray(schema.required) ? schema.required : [];
    const next = {
      ...schema,
      properties: { ...properties, [key]: field },
      ...(required ? { required: [...new Set([...names, key])] } : {}),
    };
    onChange(next);
    setOpen(false);
    setName('');
  }
  return (
    <div className="grid gap-3 rounded-w border border-w-line p-3">
      <div className="grid grid-cols-2 gap-2">
        <Input
          label={t('output.name')}
          autoFocus
          value={name}
          error={conflict ? t('output.duplicate') : undefined}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <EnumSelect
          label={t('output.type')}
          values={[...types]}
          value={kind}
          display={(k) => (k === 'number' ? t('form.number') : t(`graph.type.${k}`))}
          onChange={setKind}
        />
      </div>
      <div className="flex flex-wrap gap-4">
        <Switch label={t('output.many')} checked={many} onChange={setMany} />
        <Switch label={t('output.required')} checked={required} onChange={setRequired} />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={() => setOpen(false)}>
          {t('action.cancel')}
        </Button>
        <Button variant="primary" onClick={add} disabled={!key || conflict}>
          {t('output.add')}
        </Button>
      </div>
    </div>
  );
}
