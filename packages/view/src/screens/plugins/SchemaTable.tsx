import type { JsonSchema } from '@yes-chef/core/api';
import { useT, type TextKey } from '../../i18n';
import { Muted } from './parts';
import { schemaRows } from './schema-rows';

/**
 * Property table format: name, display name, type, required. If no type is specified, show a single line with
 * "missing". If a type exists but the property is missing, indicate that the property is absent.
 */
export function SchemaTable({
  label,
  schema,
  missing,
}: {
  label: TextKey;
  schema: JsonSchema | undefined;
  missing: TextKey;
}) {
  const t = useT();
  const rows = schemaRows(schema);

  if (rows.length === 0) {
    return (
      <div className="flex flex-col gap-1">
        <p className="w-caption">{t(label)}</p>
        <Muted>{schema === undefined ? t(missing) : t('screen.plugins.schema.noProperties')}</Muted>
      </div>
    );
  }
  return (
    <table className="w-full text-left text-w-sm">
      <caption className="w-caption pb-1 text-left">{t(label)}</caption>
      <thead>
        <tr className="text-w-fg-3">
          <th scope="col" className="py-1 pr-3 font-medium">
            {t('common.name')}
          </th>
          <th scope="col" className="py-1 pr-3 font-medium">
            {t('screen.plugins.schema.title')}
          </th>
          <th scope="col" className="py-1 pr-3 font-medium">
            {t('screen.plugins.schema.type')}
          </th>
          <th scope="col" className="py-1 font-medium">
            {t('screen.plugins.schema.required')}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name} className="border-t border-w-line align-top">
            <td className="w-mono py-1 pr-3 break-all">{row.name}</td>
            <td className="py-1 pr-3 text-w-fg-2">{row.title ?? ''}</td>
            <td className="w-mono py-1 pr-3 break-all text-w-fg-2">{row.type ?? t('screen.plugins.schema.anyType')}</td>
            <td className="py-1 text-w-fg-2">{row.required ? t('screen.plugins.schema.required') : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
