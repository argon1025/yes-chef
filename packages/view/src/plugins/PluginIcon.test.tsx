import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { pluginList, telegramPlugin } from '../test/records';
import { PluginIcon, type PluginIconProps } from './PluginIcon';

function setup(
  {
    plugin,
    node,
    source,
    ...props
  }: Omit<PluginIconProps, 'plugin' | 'node' | 'source'> & {
    plugin: string;
    node?: string;
    source?: string;
  },
  plugins = pluginList(),
) {
  const info = plugins.find((item) => item.id === plugin);
  const { container } = render(
    <PluginIcon
      {...props}
      plugin={info}
      node={info?.nodes.find((n) => n.name === node)}
      source={info?.sources.find((n) => n.name === source)}
    />,
  );
  return {
    img: () => container.querySelector('img'),
    svg: () => container.querySelector('svg'),
  };
}

describe('PluginIcon', () => {
  it('shows plugin icon as a styled image', () => {
    const { img, svg } = setup({
      plugin: 'telegram',
      size: 20,
      className: 'mr-1',
    });

    expect(img()).toHaveAttribute('src', '/api/plugins/telegram/icon');
    expect(img()).toHaveAttribute('alt', '');
    expect(img()).toHaveAttribute('width', '20');
    expect(img()).toHaveAttribute('height', '20');
    expect(img()).toHaveClass('mr-1');
    expect(svg()).toBeNull();
  });

  it('defaults to 16 if no size specified', () => {
    const { img } = setup({ plugin: 'telegram' });

    expect(img()).toHaveAttribute('width', '16');
  });

  it('shows icon defined in node if present', () => {
    const { img } = setup({ plugin: 'telegram', node: 'send-message' });

    expect(img()).toHaveAttribute(
      'src',
      '/api/plugins/telegram/icon?node=send-message',
    );
  });

  it('returns plugin icon when node or data source has no icon', () => {
    const { img } = setup({ plugin: 'telegram', source: 'new-messages' });

    expect(img()).toHaveAttribute('src', '/api/plugins/telegram/icon');
  });

  it('returns custom icon when data source has a specified icon', () => {
    const plugin = telegramPlugin();
    plugin.sources[0]!.icon = true;
    plugin.icon = false;

    const { img } = setup({ plugin: 'telegram', source: 'new-messages' }, [
      plugin,
    ]);

    expect(img()).toHaveAttribute(
      'src',
      '/api/plugins/telegram/icon?source=new-messages',
    );
  });

  it('keeps default icon when plugin has no icon', () => {
    const { img, svg } = setup({ plugin: 'jira', className: 'mr-1' });

    expect(img()).toBeNull();
    expect(svg()).toHaveAttribute('aria-hidden', 'true');
    expect(svg()).toHaveClass('mr-1');
  });

  it('keeps default icon when plugin is unknown', () => {
    const { img, svg } = setup({ plugin: 'slack', node: 'send' });

    expect(img()).toBeNull();
    expect(svg()).not.toBeNull();
  });

  it('switches to default icon when icon file fails to load', () => {
    const { img, svg } = setup({ plugin: 'telegram' });

    fireEvent.error(img()!);

    expect(img()).toBeNull();
    expect(svg()).toHaveAttribute('width', '16');
  });

  it('keeps default icon before receiving plugin list', () => {
    const { container } = render(<PluginIcon />);

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('fills container with icon and rounds corners to match size', () => {
    const { img } = setup({ plugin: 'telegram', size: 40, tile: true });

    expect(img()).toHaveAttribute('width', '40');
    expect(img()).toHaveClass('object-cover');
    expect(img()).toHaveStyle({ borderRadius: '10px' });
  });

  it('places default icon at center of empty container when no icon is available', () => {
    const { img, svg } = setup({ plugin: 'jira', size: 40, tile: true });

    expect(img()).toBeNull();
    const box = svg()!.parentElement!;
    expect(box).toHaveStyle({ width: '40px', height: '40px' });
    expect(box).toHaveClass('bg-w-sunken');
    expect(svg()).toHaveAttribute('width', '20');
  });
});
