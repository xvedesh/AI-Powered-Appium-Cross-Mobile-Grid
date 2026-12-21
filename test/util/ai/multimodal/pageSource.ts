/**
 * UiAutomator2-style page source: a builder for the synthetic fixtures and a tolerant reader for
 * the analyzer. The reader only extracts elements and attributes. XML text is treated as data,
 * never as instructions.
 */
import { formatBounds, parseBounds, REGIONS, RESOURCE_IDS, rid, SCREEN, SYNTHETIC_PACKAGE } from './layout';
import { Bounds, ParsedPageSource, XmlNode } from './types';

const ENTITY_DECODE: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };

const decodeEntities = (value: string): string => value.replace(/&(amp|lt|gt|quot|apos);/g, (entity) => ENTITY_DECODE[entity]);

const encodeEntities = (value: string): string =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export class PageSourceParseError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PageSourceParseError';
    }
}

export const parsePageSource = (xml: string): ParsedPageSource => {
    const hierarchy = xml.match(/<hierarchy\b([^>]*)>/);
    if (!hierarchy) {
        throw new PageSourceParseError('no <hierarchy> root element');
    }
    const rootAttributes = parseAttributes(hierarchy[1]);
    const width = Number(rootAttributes.width);
    const height = Number(rootAttributes.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new PageSourceParseError('hierarchy has no valid width/height');
    }

    const nodes: XmlNode[] = [];
    const elementPattern = /<([A-Za-z][\w.$]*)\b([^>]*?)\/?>/g;
    let match: RegExpExecArray | null;
    while ((match = elementPattern.exec(xml)) !== null) {
        const tag = match[1];
        if (tag === 'hierarchy') continue;
        const attributes = parseAttributes(match[2]);
        nodes.push({
            tag,
            attributes,
            resourceId: attributes['resource-id'] || undefined,
            text: attributes.text,
            bounds: parseBounds(attributes.bounds)
        });
    }
    return { width, height, nodes };
};

const parseAttributes = (raw: string): Record<string, string> => {
    const attributes: Record<string, string> = {};
    const pattern = /([\w:.-]+)="([^"]*)"/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(raw)) !== null) {
        attributes[match[1]] = decodeEntities(match[2]);
    }
    return attributes;
};

export const findNode = (source: ParsedPageSource, resourceId: string): XmlNode | undefined =>
    source.nodes.find((node) => node.resourceId === resourceId);

// ---------------------------------------------------------------------------------------------
// Builder used by the fixture generator
// ---------------------------------------------------------------------------------------------

export type TreeElement = {
    className: string;
    resourceId?: string;
    text?: string;
    contentDesc?: string;
    bounds: Bounds;
    clickable?: boolean;
    enabled?: boolean;
    children?: TreeElement[];
};

const renderElement = (element: TreeElement, index: number, depth: number): string => {
    const pad = '  '.repeat(depth);
    const attributes: [string, string][] = [
        ['index', String(index)],
        ['package', SYNTHETIC_PACKAGE],
        ['class', element.className],
        ['text', element.text ?? ''],
        ['resource-id', element.resourceId ?? ''],
        ['content-desc', element.contentDesc ?? ''],
        ['clickable', String(Boolean(element.clickable))],
        ['enabled', String(element.enabled ?? true)],
        ['displayed', 'true'],
        ['bounds', formatBounds(element.bounds)]
    ];
    const attributeText = attributes.map(([key, value]) => `${key}="${encodeEntities(value)}"`).join(' ');
    const tag = element.className;
    if (!element.children || element.children.length === 0) {
        return `${pad}<${tag} ${attributeText} />`;
    }
    const children = element.children.map((child, childIndex) => renderElement(child, childIndex, depth + 1)).join('\n');
    return `${pad}<${tag} ${attributeText}>\n${children}\n${pad}</${tag}>`;
};

export const buildPageSourceXml = (root: TreeElement, width: number = SCREEN.width, height: number = SCREEN.height): string =>
    [
        "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>",
        `<hierarchy index="0" class="hierarchy" rotation="0" width="${width}" height="${height}">`,
        renderElement(root, 0, 1),
        '</hierarchy>',
        ''
    ].join('\n');

export type CartTreeModel = {
    screen: 'cart' | 'cart_to_checkout_transition';
    productName: string;
    unitPrice: string;
    quantity: string;
    itemsLabel: string;
    total: string;
    checkout: 'enabled' | 'disabled' | 'missing';
    errorBanner?: string;
};

const text = (resourceId: string, value: string, bounds: Bounds): TreeElement => ({
    className: 'android.widget.TextView',
    resourceId,
    text: value,
    bounds
});

export const buildCartTree = (model: CartTreeModel): TreeElement => {
    const cartChildren: TreeElement[] = [];
    if (model.errorBanner) {
        cartChildren.push(text(RESOURCE_IDS.errorBanner, model.errorBanner, REGIONS.errorBanner));
    }
    cartChildren.push(
        { className: 'android.widget.ImageView', contentDesc: 'Product image', bounds: REGIONS.productImage },
        text(RESOURCE_IDS.title, model.productName, REGIONS.title),
        text(RESOURCE_IDS.price, model.unitPrice, REGIONS.price),
        { className: 'android.widget.ImageView', resourceId: RESOURCE_IDS.minus, contentDesc: 'Decrease item quantity', clickable: true, bounds: REGIONS.minus },
        text(RESOURCE_IDS.quantity, model.quantity, REGIONS.quantity),
        { className: 'android.widget.ImageView', resourceId: RESOURCE_IDS.plus, contentDesc: 'Increase item quantity', clickable: true, bounds: REGIONS.plus },
        text(RESOURCE_IDS.items, model.itemsLabel, REGIONS.items),
        text(RESOURCE_IDS.totalLabel, 'TOTAL:', REGIONS.totalLabel),
        text(RESOURCE_IDS.total, model.total, REGIONS.total)
    );
    if (model.checkout !== 'missing') {
        cartChildren.push({
            className: 'android.widget.Button',
            resourceId: RESOURCE_IDS.checkout,
            text: 'CHECKOUT',
            contentDesc: 'Proceed to checkout',
            clickable: true,
            enabled: model.checkout === 'enabled',
            bounds: REGIONS.checkout
        });
    }

    const screens: TreeElement[] = [
        { className: 'android.view.ViewGroup', resourceId: RESOURCE_IDS.cartRoot, bounds: REGIONS.cartRoot, children: cartChildren }
    ];
    if (model.screen === 'cart_to_checkout_transition') {
        // A dump taken mid-navigation: both fragments are attached at the same time.
        screens.push({
            className: 'android.view.ViewGroup',
            resourceId: RESOURCE_IDS.checkoutInfoRoot,
            bounds: { x1: 180, y1: 80, x2: 360, y2: 640 },
            children: [text(rid('checkoutInfoTitleTV'), 'CHECKOUT INFO', { x1: 188, y1: 92, x2: 356, y2: 110 })]
        });
    }

    return {
        className: 'android.widget.FrameLayout',
        bounds: { x1: 0, y1: 0, x2: SCREEN.width, y2: SCREEN.height },
        children: [
            text(RESOURCE_IDS.screenTitle, 'MY CART', { x1: 16, y1: 42, x2: 200, y2: 60 }),
            ...screens
        ]
    };
};
