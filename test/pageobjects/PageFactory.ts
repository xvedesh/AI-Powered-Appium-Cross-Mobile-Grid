import iosLogin from './ios/ios.login.page';
import androidLogin from './android/android.login.page';
import webLogin from './web/web.login.page';

import iosHome from './ios/ios.home.page';
import androidHome from './android/android.home.page';
import webHome from './web/web.home.page';

import iosMenu from './ios/ios.menu.page';
import androidMenu from './android/android.menu.page';
import webMenu from './web/web.menu.page';
import iosCatalog from './ios/ios.catalog.page';
import androidCatalog from './android/android.catalog.page';
import webCatalog from './web/web.catalog.page';
import iosCart from './ios/ios.cart.page';
import androidCart from './android/android.cart.page';
import webCart from './web/web.cart.page';

import { ILoginPage } from './LoginPage';
import { IHomePage } from './HomePage';
import { IMainMenuPage } from './MainMenuPage';
import { ICatalogPage } from './CatalogPage';
import { ICartPage } from './CartPage';
import { PageVariant, resolvePageVariant } from './pageVariant';

export class PageFactory {
    /**
     * Routing decision (pure, unit-tested in test/unit/pageVariant.test.ts):
     * non-empty browserName -> web, otherwise iOS/Android by driver traits.
     */
    private static get variant(): PageVariant {
        return resolvePageVariant({
            browserName: driver.capabilities.browserName,
            isMobile: driver.isMobile,
            isIOS: driver.isIOS
        });
    }

    private static pick<T>(implementations: Record<PageVariant, T>): T {
        return implementations[this.variant];
    }

    /**
     * Centralized factory to return the correct LoginPage implementation
     */
    static get login(): ILoginPage {
        return this.pick<ILoginPage>({ ios: iosLogin, android: androidLogin, web: webLogin });
    }

    /**
     * Centralized factory to return the correct HomePage implementation
     */
    static get home(): IHomePage {
        return this.pick<IHomePage>({ ios: iosHome, android: androidHome, web: webHome });
    }

    /**
     * Menu Page implementation for the 'More' tab flow
     */
    static get menu(): IMainMenuPage {
        return this.pick<IMainMenuPage>({ ios: iosMenu, android: androidMenu, web: webMenu });
    }

    static get catalog(): ICatalogPage {
        return this.pick<ICatalogPage>({ ios: iosCatalog, android: androidCatalog, web: webCatalog });
    }

    static get cart(): ICartPage {
        return this.pick<ICartPage>({ ios: iosCart, android: androidCart, web: webCart });
    }
}

export default PageFactory;
